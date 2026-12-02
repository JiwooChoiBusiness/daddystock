import { NextRequest, NextResponse } from "next/server";
import { krxTradingDay } from "@/lib/market/krxCalendar";
import { kakaoConfigured, sendToMe } from "@/lib/kakao/api";
import { listKakaoUsers, saveKakaoUser } from "@/lib/kakao/store";
import { krxConfigured, KrxApiError } from "@/lib/krx/openapi";
import type { KrxSnapshot } from "@/lib/krx/snapshot";
import { collectDays, NotReady } from "@/lib/krx/collectPrices";
import { collectFlows } from "@/lib/krx/collectFlows";
import { portalConfigured } from "@/lib/krx/dataPortal";
import {
  buildMoversMessage,
  DEFAULT_MOVERS_PREFS,
  MAX_STREAK,
  selectMovers,
  type MoversPrefs,
} from "@/lib/krx/movers";

// 국장 개장일 오전 8시대 카카오톡 알림 (Vercel Cron이 GET으로 호출 — vercel.json. GitHub Actions는 수동 실행용).
// 전날 저녁 장 마감 수집(/api/cron/evening)이 받아둔 데이터로 보내므로 KRX 공식 API 공개(08:00)를 기다리지 않는다.
// 내용: 전 영업일 기준 N일 연속 상승·하락한 개별주 (사용자별 N·시장 설정).
// KRX OPEN API는 전 영업일 시세를 당일 08:00에 공개 → 응답 notReady=true면 워크플로가 재시도.
// ?dry=1  : 발송 없이 판정·메시지 미리보기만
// ?force=1: 휴장일이어도 / 이미 보낸 기준일이어도 발송 (테스트용)
// 발송 후 같은 날짜들의 투자자별 순매수(개인·외국인·기관)도 수집한다 (수급 대시보드).
export const maxDuration = 60;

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
  // 늦게 밀려 온 예약 실행이 밤에 보내고 다음 날 아침 알림을 '이미 보냄'으로 막지 않도록 07~12시(KST)만
  const kstHour = new Date(Date.now() + 9 * 3600_000).getUTCHours();
  if (!force && !dry && (kstHour < 7 || kstHour >= 12)) {
    return NextResponse.json({ ok: true, skipped: "outside-morning-window", kstHour });
  }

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

// Vercel Cron은 GET으로 호출한다 (Authorization: Bearer CRON_SECRET 자동 첨부)
export const GET = POST;
