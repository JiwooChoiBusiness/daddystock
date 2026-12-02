// 연속 상승·하락 카카오톡 알림 발송 (서버 전용) — 장 마감 수집(/api/cron/evening)과 수동 실행(/api/cron/morning)이 공유
import { sendToMe } from "@/lib/kakao/api";
import { listKakaoUsers, saveKakaoUser, type KakaoUser } from "@/lib/kakao/store";
import { buildMoversMessage, DEFAULT_MOVERS_PREFS, selectMovers, type MoversPrefs } from "@/lib/krx/movers";
import type { KrxSnapshot } from "@/lib/krx/snapshot";

export type SendStatus = "sent" | "skipped" | "off" | "failed" | "preview";
export interface SendResult {
  nickname: string;
  status: SendStatus;
  preview?: string;
}

const prefsOf = (u: KakaoUser): MoversPrefs => ({ ...DEFAULT_MOVERS_PREFS, ...u.alerts?.movers });

/** days: 오래된 날 → 최근 날. 마지막 날 기준으로 사용자별 설정대로 발송. 같은 기준일은 한 번만 (force면 무시) */
export async function sendMoversAlerts(
  days: KrxSnapshot[],
  origin: string,
  opts: { dry?: boolean; force?: boolean; test?: boolean; only?: string } = {}
): Promise<SendResult[]> {
  const basDd = days[days.length - 1].basDd;
  const dayRows = days.map((d) => d.rows);
  const results: SendResult[] = [];
  for (const user of await listKakaoUsers()) {
    if (opts.only && user.nickname !== opts.only) continue; // 테스트: 지정한 사람에게만
    const prefs = prefsOf(user);
    if (!prefs.enabled) {
      results.push({ nickname: user.nickname, status: "off" });
      continue;
    }
    if (user.lastMoversDd === basDd && !opts.force) {
      results.push({ nickname: user.nickname, status: "skipped" });
      continue;
    }
    const text = buildMoversMessage(basDd, selectMovers(dayRows, prefs), prefs.streakDays);
    const markets = (["KOSPI", "KOSDAQ"] as const).filter((m) => prefs.markets[m]).join(",");
    const url = `${origin}/movers?d=${basDd}&n=${prefs.streakDays}&m=${markets}`;
    if (opts.dry) {
      results.push({ nickname: user.nickname, status: "preview", preview: text });
      continue;
    }
    try {
      const fresh = await sendToMe(user, { text, url, buttonTitle: "전체 보기" });
      await saveKakaoUser({ ...fresh, lastSentAt: Date.now(), ...(opts.test ? {} : { lastMoversDd: basDd }) });
      results.push({ nickname: user.nickname, status: "sent" });
    } catch {
      results.push({ nickname: user.nickname, status: "failed" }); // 토큰 만료 등 — 재연결 필요
    }
  }
  return results;
}

/** 관리자(admin 표시된 사용자)에게만 안내 카톡. 실패해도 예외를 던지지 않는다 */
export async function notifyAdmins(text: string, origin: string): Promise<string[]> {
  const sent: string[] = [];
  for (const user of (await listKakaoUsers()).filter((u) => u.admin)) {
    try {
      const fresh = await sendToMe(user, { text: text.slice(0, 200), url: `${origin}/movers`, buttonTitle: "대시보드 열기" });
      await saveKakaoUser({ ...fresh, lastSentAt: Date.now() });
      sent.push(user.nickname);
    } catch {
      // 안내조차 못 보내면 할 수 있는 게 없음 — 응답 본문에만 남김
    }
  }
  return sent;
}
