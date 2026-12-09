// 목표가·손절가 도달 카톡 (저녁 수집 뒤): 계정에 저장된 진입가·목표가·손절가를 그날 장중 고가·저가와 비교.
// 같은 가격으로는 한 번만 알림 (목표가·손절가를 바꾸면 다시). 국내 종목(.KS/.KQ)만.
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { listKakaoUsers, saveKakaoUser } from "@/lib/kakao/store";
import { sendToMe } from "@/lib/kakao/api";
import { findByKakaoId } from "@/lib/auth/users";
import { loadUserData } from "@/lib/userdata/store";
import { getText, putText, storeEnabled } from "@/lib/server/objectStore";

export interface LevelHit {
  symbol: string;
  name: string;
  kind: "target" | "stop";
  level: number; // 사용자가 정한 가격
  touched: number; // 그날 고가(목표) 또는 저가(손절)
  close: number;
}
type Levels = Record<string, { target?: number; stop?: number }>;
/** 종목별로 이미 알린 가격 (t: 목표가, s: 손절가) */
export type SentLevels = Record<string, { t?: number; s?: number }>;

const SYMBOL = /^([0-9A-Z]{6})\.(KS|KQ)$/;

export function findLevelHits(levels: Levels, rows: Map<string, KrxDailyRow>, sent: SentLevels): LevelHit[] {
  const hits: LevelHit[] = [];
  for (const [symbol, lv] of Object.entries(levels)) {
    const m = SYMBOL.exec(symbol);
    const row = m ? rows.get(m[1]) : undefined;
    if (!row || !row.close) continue;
    const high = row.high && row.high > 0 ? row.high : row.close;
    const low = row.low && row.low > 0 ? row.low : row.close;
    if (lv.target && lv.target > 0 && high >= lv.target && sent[symbol]?.t !== lv.target) {
      hits.push({ symbol, name: row.name, kind: "target", level: lv.target, touched: high, close: row.close });
    }
    if (lv.stop && lv.stop > 0 && low <= lv.stop && sent[symbol]?.s !== lv.stop) {
      hits.push({ symbol, name: row.name, kind: "stop", level: lv.stop, touched: low, close: row.close });
    }
  }
  return hits;
}

const won = (v: number) => Math.round(v).toLocaleString("ko-KR");
const md = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6, 8))}`;

/** 카카오 200자 안에: 넘치면 '외 N개' */
export function buildLevelsMessage(basDd: string, hits: LevelHit[], limit = 200): string {
  const lines = hits.map((h) =>
    h.kind === "target"
      ? `🎯 ${h.name} 목표가 ${won(h.level)} 도달 (고가 ${won(h.touched)}, 종가 ${won(h.close)})`
      : `⚠️ ${h.name} 손절가 ${won(h.level)} 이탈 (저가 ${won(h.touched)}, 종가 ${won(h.close)})`
  );
  let text = `[${md(basDd)} 목표가·손절가 알림]`;
  for (let i = 0; i < lines.length; i++) {
    const rest = lines.length - i - 1;
    const tail = rest > 0 ? `\n외 ${rest}개` : "";
    if ((text + "\n" + lines[i] + tail).length > limit) {
      text += `\n외 ${lines.length - i}개`;
      break;
    }
    text += "\n" + lines[i];
  }
  return text.slice(0, limit);
}

const sentKey = (accountId: string) => `alerts-levels/${accountId}.json`;

export interface LevelSendResult {
  nickname: string;
  status: "sent" | "none" | "off" | "no-account" | "failed" | "preview";
  hits?: number;
  preview?: string;
}

/** 카카오 연결된 사람마다: 계정의 진입가·목표가를 그날 시세와 비교해 도달한 것만 한 통으로 */
export async function sendLevelAlerts(
  basDd: string,
  rows: KrxDailyRow[],
  origin: string,
  opts: { dry?: boolean; test?: boolean; only?: string } = {}
): Promise<LevelSendResult[]> {
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const out: LevelSendResult[] = [];
  for (const user of await listKakaoUsers()) {
    if (opts.only && user.nickname !== opts.only) continue;
    if (user.alerts?.levels?.enabled === false) {
      out.push({ nickname: user.nickname, status: "off" });
      continue;
    }
    const acct = await findByKakaoId(user.kakaoId).catch(() => null);
    if (!acct) {
      out.push({ nickname: user.nickname, status: "no-account" });
      continue;
    }
    const levels = ((await loadUserData(acct.id)).data.levels ?? {}) as Levels;
    const sentText = storeEnabled() ? await getText(sentKey(acct.id)) : null;
    const sent: SentLevels = opts.test ? {} : sentText ? (JSON.parse(sentText) as SentLevels) : {};
    const hits = findLevelHits(levels, byCode, sent);
    if (!hits.length) {
      out.push({ nickname: user.nickname, status: "none" });
      continue;
    }
    const text = buildLevelsMessage(basDd, hits);
    if (opts.dry) {
      out.push({ nickname: user.nickname, status: "preview", hits: hits.length, preview: text });
      continue;
    }
    try {
      const url = hits.length === 1 ? `${origin}/stock/${hits[0].symbol}` : `${origin}/`;
      const fresh = await sendToMe(user, { text, url, buttonTitle: hits.length === 1 ? "종목 보기" : "관심종목 보기" });
      await saveKakaoUser({ ...fresh, lastSentAt: Date.now() });
      if (!opts.test && storeEnabled()) {
        for (const h of hits) sent[h.symbol] = { ...sent[h.symbol], ...(h.kind === "target" ? { t: h.level } : { s: h.level }) };
        await putText(sentKey(acct.id), JSON.stringify(sent));
      }
      out.push({ nickname: user.nickname, status: "sent", hits: hits.length });
    } catch {
      out.push({ nickname: user.nickname, status: "failed" });
    }
  }
  return out;
}
