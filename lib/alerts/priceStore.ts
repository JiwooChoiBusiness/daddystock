// 가격 알림 저장·확인·발송 (서버 전용). 키: price-alerts/<계정>.json — 로컬은 .lab-store 파일.
// 장중: GitHub Actions가 5분마다 /api/cron/price-alerts → 오늘 1분봉으로 닿았는지 보고 바로 카톡.
// 저녁: 장중 확인이 빠졌을 때를 위해 저녁 수집 뒤 그날 고가·저가로 한 번 더 (어제까지 정한 알림만).
// 처음 열 때 예전 목표가·손절가(종목 화면 '진입가·목표가')를 알림으로 옮김 — 이미 카톡이 나간 것은 '도착함'으로.
import { getText, listKeys, putText, storeEnabled } from "@/lib/server/objectStore";
import { listKakaoUsers, saveKakaoUser } from "@/lib/kakao/store";
import { sendToMe } from "@/lib/kakao/api";
import { findByKakaoId } from "@/lib/auth/users";
import { loadUserData } from "@/lib/userdata/store";
import { yahooFetch } from "@/lib/yahoo/client";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { buildAlertMessage, firstHit, type Bar, type PriceAlert } from "./price";

const DEV_DIR = ".lab-store";
const key = (owner: string) => `price-alerts/${owner}.json`;

interface Stored {
  v: 1;
  items: PriceAlert[];
}

async function devFile(k: string) {
  const fs = await import("node:fs/promises");
  await fs.mkdir(DEV_DIR, { recursive: true });
  return { fs, file: `${DEV_DIR}/${k.replace(/[/\\]/g, "__")}` };
}
async function readRaw(owner: string): Promise<Stored | null> {
  let t: string | null;
  if (storeEnabled()) t = await getText(key(owner));
  else {
    const { fs, file } = await devFile(key(owner));
    t = await fs.readFile(file, "utf8").catch(() => null);
  }
  return t ? (JSON.parse(t) as Stored) : null;
}
export async function saveAlerts(owner: string, items: PriceAlert[]): Promise<void> {
  const t = JSON.stringify({ v: 1, items } satisfies Stored);
  if (storeEnabled()) return putText(key(owner), t);
  const { fs, file } = await devFile(key(owner));
  await fs.writeFile(file, t, "utf8");
}

export const newAlertId = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 예전 목표가·손절가 → 가격 알림 (한 번만) */
async function migrate(owner: string): Promise<PriceAlert[]> {
  const levels = ((await loadUserData(owner).catch(() => null))?.data.levels ?? {}) as Record<string, { entry?: number; target?: number; stop?: number; updatedAt?: number }>;
  const sentText = storeEnabled() ? await getText(`alerts-levels/${owner}.json`) : null;
  const sent = sentText ? (JSON.parse(sentText) as Record<string, { t?: number; s?: number }>) : {};
  const items: PriceAlert[] = [];
  for (const [symbol, lv] of Object.entries(levels)) {
    const base = lv.entry && lv.entry > 0 ? lv.entry : 0;
    const at = lv.updatedAt ?? Date.now();
    const mk = (dir: PriceAlert["dir"], price: number, done: boolean): PriceAlert => ({
      id: newAlertId(),
      symbol,
      name: symbol.slice(0, 6),
      dir,
      price,
      basePrice: base || price,
      createdAt: at,
      ...(done ? { hitAt: at, hitPrice: price, via: "evening" as const } : {}),
    });
    if (lv.target && lv.target > 0) items.push(mk("above", lv.target, sent[symbol]?.t === lv.target));
    if (lv.stop && lv.stop > 0) items.push(mk("below", lv.stop, sent[symbol]?.s === lv.stop));
  }
  return items;
}

/** 내 가격 알림 (처음이면 예전 목표가·손절가를 옮겨 둠). names: 코드 → 종목 이름 (옮길 때 이름 채우기) */
export async function loadAlerts(owner: string, names?: Map<string, string>): Promise<PriceAlert[]> {
  const s = await readRaw(owner);
  if (s) return s.items;
  const items = await migrate(owner);
  for (const a of items) a.name = names?.get(a.symbol.slice(0, 6)) ?? a.name;
  await saveAlerts(owner, items);
  return items;
}

/** 오늘(한국 시간) 1분봉 — 정규장만 */
export async function fetchTodayBars(symbol: string): Promise<{ bars: Bar[]; price: number | null }> {
  type R = { chart: { result: { meta: { regularMarketPrice?: number }; timestamp?: number[]; indicators: { quote: { high: (number | null)[]; low: (number | null)[] }[] } }[] | null } };
  const raw = await yahooFetch<R>(`/v8/finance/chart/${encodeURIComponent(symbol)}`, { range: "1d", interval: "1m", includePrePost: "false" }, 30);
  const r = raw.chart.result?.[0];
  const q = r?.indicators.quote?.[0];
  const bars: Bar[] = [];
  (r?.timestamp ?? []).forEach((t, i) => {
    const h = q?.high[i], l = q?.low[i];
    if (h != null && l != null && h > 0 && l > 0) bars.push({ time: t * 1000, high: h, low: l });
  });
  return { bars, price: r?.meta.regularMarketPrice ?? null };
}

/** 계정 → 카카오 받는 사람 (알림 켠 사람만) */
async function kakaoByAccount() {
  const map = new Map<string, Awaited<ReturnType<typeof listKakaoUsers>>[number]>();
  for (const u of await listKakaoUsers()) {
    if (u.alerts?.levels?.enabled === false) continue;
    const acct = await findByKakaoId(u.kakaoId).catch(() => null);
    if (acct) map.set(acct.id, u);
  }
  return map;
}

async function owners(): Promise<string[]> {
  if (!storeEnabled()) return [];
  return (await listKeys("price-alerts/")).map((k) => k.slice("price-alerts/".length).replace(/\.json$/, "")).filter(Boolean);
}

export interface AlertRunResult {
  accounts: number;
  checked: number;
  hits: number;
  bars?: Record<string, number>; // dry: 종목별 받은 1분봉 수
  wouldHit?: { owner: string; name: string; price: number; dir: string }[]; // dry: 닿았다고 볼 알림
  sent: { owner: string; hits: number; status: "sent" | "no-kakao" | "failed" }[];
}

async function deliver(owner: string, items: PriceAlert[], hits: PriceAlert[], kakao: Awaited<ReturnType<typeof kakaoByAccount>>, origin: string, out: AlertRunResult) {
  await saveAlerts(owner, items); // 닿은 건 먼저 '도착함'으로 (카톡이 실패해도 같은 알림이 거듭 가지 않게)
  out.hits += hits.length;
  const user = kakao.get(owner);
  if (!user) return out.sent.push({ owner, hits: hits.length, status: "no-kakao" });
  try {
    const url = hits.length === 1 ? `${origin}/stock/${hits[0].symbol}` : `${origin}/search`;
    const fresh = await sendToMe(user, { text: buildAlertMessage(hits), url, buttonTitle: hits.length === 1 ? "종목 보기" : "가격 알림 보기" });
    await saveKakaoUser({ ...fresh, lastSentAt: Date.now() });
    out.sent.push({ owner, hits: hits.length, status: "sent" });
  } catch (e) {
    console.error("[price-alerts] kakao", owner, e);
    out.sent.push({ owner, hits: hits.length, status: "failed" });
  }
}

/** 장중 확인: 아직 안 닿은 알림을 오늘 1분봉으로. dry = 확인만 (저장·카톡 없음) */
export async function runLiveAlerts(origin: string, now = Date.now(), dry = false): Promise<AlertRunResult> {
  const out: AlertRunResult = { accounts: 0, checked: 0, hits: 0, sent: [] };
  const list = await owners();
  if (!list.length) return out;
  const kakao = await kakaoByAccount();
  const cache = new Map<string, Promise<Bar[]>>();
  const barsOf = (symbol: string) => {
    if (!cache.has(symbol)) cache.set(symbol, fetchTodayBars(symbol).then((r) => r.bars).catch(() => []));
    return cache.get(symbol)!;
  };
  for (const owner of list) {
    const s = await readRaw(owner);
    const active = (s?.items ?? []).filter((a) => !a.hitAt);
    if (!s || !active.length) continue;
    out.accounts++;
    const hits: PriceAlert[] = [];
    for (const a of active) {
      out.checked++;
      const h = firstHit(a, await barsOf(a.symbol), a.createdAt);
      if (h) {
        Object.assign(a, { hitAt: Math.min(now, h.at + 60_000), hitPrice: h.price, via: "live" as const });
        hits.push(a);
      }
    }
    if (dry) {
      out.hits += hits.length;
      (out.wouldHit ??= []).push(...hits.map((h) => ({ owner, name: h.name, price: h.price, dir: h.dir })));
      continue;
    }
    if (hits.length) await deliver(owner, s.items, hits, kakao, origin, out);
  }
  if (dry) out.bars = Object.fromEntries(await Promise.all([...cache.entries()].map(async ([k, v]) => [k, (await v).length] as const)));
  return out;
}

/** 저녁 점검: 장중 확인이 빠졌을 때 — 어제까지 정한 알림을 그날 고가·저가로 */
export async function runEveningAlerts(basDd: string, rows: KrxDailyRow[], origin: string): Promise<AlertRunResult> {
  const out: AlertRunResult = { accounts: 0, checked: 0, hits: 0, sent: [] };
  const list = await owners();
  if (!list.length) return out;
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const open = Date.parse(`${basDd.slice(0, 4)}-${basDd.slice(4, 6)}-${basDd.slice(6, 8)}T09:00:00+09:00`);
  const kakao = await kakaoByAccount();
  for (const owner of list) {
    const s = await readRaw(owner);
    const active = (s?.items ?? []).filter((a) => !a.hitAt && a.createdAt < open);
    if (!s || !active.length) continue;
    out.accounts++;
    const hits: PriceAlert[] = [];
    for (const a of active) {
      out.checked++;
      const r = byCode.get(a.symbol.slice(0, 6));
      const high = r?.high && r.high > 0 ? r.high : r?.close;
      const low = r?.low && r.low > 0 ? r.low : r?.close;
      if (!r || !high || !low) continue;
      if (a.dir === "above" ? high >= a.price : low <= a.price) {
        Object.assign(a, { hitAt: open + 6.5 * 3600_000, hitPrice: a.dir === "above" ? high : low, via: "evening" as const });
        hits.push(a);
      }
    }
    if (hits.length) await deliver(owner, s.items, hits, kakao, origin, out);
  }
  return out;
}
