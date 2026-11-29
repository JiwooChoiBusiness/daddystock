import { NextRequest, NextResponse } from "next/server";
import { krxTradingDay, previousKrxTradingDays } from "@/lib/market/krxCalendar";
import { kakaoConfigured, sendToMe } from "@/lib/kakao/api";
import { listKakaoUsers, saveKakaoUser } from "@/lib/kakao/store";
import { fetchKrxDaily, krxConfigured, KrxApiError } from "@/lib/krx/openapi";
import { loadSnapshot, saveSnapshot, type KrxSnapshot } from "@/lib/krx/snapshot";
import { collectFlows } from "@/lib/krx/collectFlows";
import { portalConfigured } from "@/lib/krx/dataPortal";
import {
  buildMoversMessage,
  DEFAULT_MOVERS_PREFS,
  MAX_STREAK,
  selectMovers,
  type MoversPrefs,
} from "@/lib/krx/movers";

// 국장 개장일 오전 8시 10분 카카오톡 알림 (GitHub Actions가 호출).
// 내용: 전 영업일 기준 N일 연속 상승·하락한 개별주 (사용자별 N·시장 설정).
// KRX OPEN API는 전 영업일 시세를 당일 08:00에 공개 → 응답 notReady=true면 워크플로가 재시도.
// ?dry=1  : 발송 없이 판정·메시지 미리보기만
// ?force=1: 휴장일이어도 / 이미 보낸 기준일이어도 발송 (테스트용)
// 발송 후 같은 날짜들의 투자자별 순매수(개인·외국인·기관)도 수집한다 (수급 대시보드).
export const maxDuration = 60;

class NotReady extends Error {}

/** 저장된 스냅샷 우선, 없으면 KRX에서 받아 저장. 휴장일 등으로 비어 있으면 null */
async function getDay(basDd: string, persist: boolean): Promise<KrxSnapshot | null> {
  const cached = await loadSnapshot(basDd);
  if (cached) return cached;
  const [kospi, kosdaq] = await Promise.all([fetchKrxDaily("KOSPI", basDd), fetchKrxDaily("KOSDAQ", basDd)]);
  if (kospi.length === 0 && kosdaq.length === 0) return null;
  const snap = { basDd, rows: [...kospi, ...kosdaq], savedAt: Date.now() };
  if (persist) await saveSnapshot(snap);
  return snap;
}

/** 최근 거래일부터 거슬러 올라가며 데이터가 있는 날 need개 수집 (오래된 → 최근) */
async function collectDays(need: number, persist: boolean): Promise<KrxSnapshot[]> {
  const candidates = previousKrxTradingDays(need + 4).map((d) => d.replace(/-/g, "")).reverse();
  const out: KrxSnapshot[] = [];
  for (const [i, dd] of candidates.entries()) {
    const snap = await getDay(dd, persist);
    if (!snap) {
      if (i === 0) throw new NotReady(); // 가장 최근 거래일이 비었으면 아직 공개 전
      continue; // 휴장일 목록에 없던 휴장일 등
    }
    out.unshift(snap);
    if (out.length >= need) break;
  }
  return out;
}

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  if (!kakaoConfigured() || !krxConfigured()) {
    return NextResponse.json(
      { error: { code: "NOT_CONFIGURED", kakao: kakaoConfigured(), krx: krxConfigured() } },
      { status: 503 }
    );
  }

  const dry = req.nextUrl.searchParams.get("dry") === "1";
  // test=1: 실제 발송하되 '보낸 기준일' 기록을 남기지 않음 → 같은 기준일의 정식 알림이 건너뛰어지지 않음
  const test = req.nextUrl.searchParams.get("test") === "1";
  const force = req.nextUrl.searchParams.get("force") === "1" || test;
  const today = krxTradingDay();
  if (!today.open && !force) return NextResponse.json({ ok: true, skipped: today.reason, date: today.date });

  const users = await listKakaoUsers();
  const prefsOf = (u: (typeof users)[number]): MoversPrefs => ({ ...DEFAULT_MOVERS_PREFS, ...u.alerts?.movers });
  // 대시보드가 2~5일을 자유롭게 볼 수 있도록 항상 최대 일수만큼 확보 (저장된 날은 재사용 — 매일 새로 받는 건 하루치)
  const need = MAX_STREAK;

  let days: KrxSnapshot[];
  try {
    days = await collectDays(need, !dry);
  } catch (e) {
    if (e instanceof NotReady) return NextResponse.json({ ok: false, notReady: true }, { status: 202 });
    const status = e instanceof KrxApiError ? e.status : 502;
    return NextResponse.json({ error: { code: "KRX_ERROR", status, message: (e as Error).message } }, { status: 502 });
  }
  const basDd = days[days.length - 1].basDd;
  const dayRows = days.map((d) => d.rows);

  const origin = req.nextUrl.origin;
  const results: { nickname: string; status: "sent" | "skipped" | "off" | "failed" | "preview"; preview?: string }[] = [];

  for (const user of users) {
    const prefs = prefsOf(user);
    if (!prefs.enabled) {
      results.push({ nickname: user.nickname, status: "off" });
      continue;
    }
    if (user.lastMoversDd === basDd && !force) {
      results.push({ nickname: user.nickname, status: "skipped" });
      continue;
    }
    const text = buildMoversMessage(basDd, selectMovers(dayRows, prefs), prefs.streakDays);
    const markets = (["KOSPI", "KOSDAQ"] as const).filter((m) => prefs.markets[m]).join(",");
    const url = `${origin}/movers?d=${basDd}&n=${prefs.streakDays}&m=${markets}`;
    if (dry) {
      results.push({ nickname: user.nickname, status: "preview", preview: text });
      continue;
    }
    try {
      const fresh = await sendToMe(user, { text, url, buttonTitle: "전체 보기" });
      await saveKakaoUser({ ...fresh, lastSentAt: Date.now(), ...(test ? {} : { lastMoversDd: basDd }) });
      results.push({ nickname: user.nickname, status: "sent" });
    } catch {
      results.push({ nickname: user.nickname, status: "failed" }); // 토큰 만료 등 — 재연결 필요
    }
  }

  // 투자자별 순매수(수급 대시보드) — 알림 발송 뒤에 수집하고, 실패해도 알림 결과에는 영향 없음
  let flows: Record<string, unknown> = { skipped: "NOT_CONFIGURED" };
  if (portalConfigured()) {
    try {
      flows = { ...(await collectFlows(days.map((d) => d.basDd), !dry)) };
    } catch (e) {
      flows = { error: (e as Error).message };
    }
  }

  return NextResponse.json({
    ok: true,
    basDd,
    days: days.map((d) => d.basDd),
    results,
    flows,
    calendarStale: !!today.calendarStale,
  });
}
