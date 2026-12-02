import { NextRequest, NextResponse } from "next/server";
import { krxTradingDay } from "@/lib/market/krxCalendar";
import { KrxPortalSession, portalConfigured } from "@/lib/krx/dataPortal";
import { saveFlowSnapshot, saveSnapshot } from "@/lib/krx/snapshot";

// 장 마감 후 당일 데이터 수집 — Vercel Cron이 16시대·18시대 두 번 GET 호출 (vercel.json, 오후 7시 전 집계 보장).
// GitHub Actions(evening.yml)는 예비. 몇 번 돌아도 결과는 같다 (같은 날짜 덮어쓰기). Bearer CRON_SECRET.
// 공식 API는 당일 데이터를 다음 날 08:00에야 주므로, 정보데이터시스템에서 당일 시세·수급을 먼저 받아 둔다
// → 저녁부터 연속·수급·반등 패턴 화면이 오늘 마감 기준. 다음 날 아침 배치가 공식 데이터로 교체한다.
// ?force=1: 휴장일·마감 전 시각이어도 실행 (테스트용), ?d=YYYYMMDD: 날짜 지정
export const maxDuration = 60;

/** 정규장 마감(15:30) 뒤 동시호가·지연 반영 여유를 두고 16:00 이후만 */
function afterClose(now = new Date()): boolean {
  const kst = new Date(now.getTime() + 9 * 3600_000);
  return kst.getUTCHours() * 60 + kst.getUTCMinutes() >= 16 * 60;
}

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  if (!portalConfigured()) return NextResponse.json({ error: { code: "NOT_CONFIGURED" } }, { status: 503 });
  const force = req.nextUrl.searchParams.get("force") === "1";
  const today = krxTradingDay();
  if (!force && !today.open) return NextResponse.json({ ok: true, skipped: today.reason, date: today.date });
  if (!force && !afterClose()) return NextResponse.json({ ok: true, skipped: "before-close", date: today.date });
  const d = req.nextUrl.searchParams.get("d");
  const basDd = d && /^\d{8}$/.test(d) ? d : today.date.replace(/-/g, "");

  try {
    const session = await KrxPortalSession.login();
    const rows = await session.dailyPrices(basDd);
    if (rows.length === 0) return NextResponse.json({ ok: false, notReady: true, basDd }, { status: 202 });
    await saveSnapshot({ basDd, rows, savedAt: Date.now(), source: "portal" });
    const flows = await session.dailyFlows(basDd);
    if (flows.length > 0) await saveFlowSnapshot({ basDd, rows: flows, savedAt: Date.now() });
    return NextResponse.json({ ok: true, basDd, prices: rows.length, flows: flows.length });
  } catch (e) {
    return NextResponse.json({ error: { code: "KRX_PORTAL_ERROR", message: (e as Error).message } }, { status: 502 });
  }
}

// Vercel Cron은 GET으로 호출한다 (Authorization: Bearer CRON_SECRET 자동 첨부)
export const GET = POST;
