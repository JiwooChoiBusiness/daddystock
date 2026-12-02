import { NextRequest, NextResponse } from "next/server";
import { krxTradingDay } from "@/lib/market/krxCalendar";
import { kakaoConfigured } from "@/lib/kakao/api";
import { sendMoversAlerts } from "@/lib/alerts/movers";
import { krxConfigured, KrxApiError } from "@/lib/krx/openapi";
import type { KrxSnapshot } from "@/lib/krx/snapshot";
import { collectDays, NotReady } from "@/lib/krx/collectPrices";
import { collectFlows } from "@/lib/krx/collectFlows";
import { portalConfigured } from "@/lib/krx/dataPortal";
import { HISTORY_DAYS } from "@/lib/krx/movers";

// 수동 실행 전용 (정기 알림은 장 마감 후 /api/cron/evening 이 보낸다). KRX 공식 API로 최근 시세를 다시 받아
// 저장(저녁 정보데이터시스템 데이터를 공식 데이터로 교체)하고, 아직 못 받은 사람에게 알림을 보낸다.
// 내용: 최근 거래일 기준 N일 연속 상승·하락한 개별주 (사용자별 N·시장 설정).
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

  // 대시보드가 2~5일을 자유롭게 볼 수 있도록 항상 최대 일수만큼 확보 (저장된 날은 재사용)
  let days: KrxSnapshot[];
  try {
    days = await collectDays(HISTORY_DAYS, !dry);
  } catch (e) {
    if (e instanceof NotReady) return NextResponse.json({ ok: false, notReady: true }, { status: 202 });
    const status = e instanceof KrxApiError ? e.status : 502;
    return NextResponse.json({ error: { code: "KRX_ERROR", status, message: (e as Error).message } }, { status: 502 });
  }
  const basDd = days[days.length - 1].basDd;
  const results = await sendMoversAlerts(days, req.nextUrl.origin, { dry, force, test });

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
