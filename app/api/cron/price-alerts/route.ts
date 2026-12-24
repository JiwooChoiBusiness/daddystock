import { NextRequest, NextResponse } from "next/server";
import { siteOrigin } from "@/lib/server/siteOrigin";
import { isAdmin } from "@/lib/admin/auth";
import { krxTradingDay } from "@/lib/market/krxCalendar";
import { runLiveAlerts } from "@/lib/alerts/priceStore";

// 장중 가격 알림 확인 (GitHub Actions 평일 09~16시 5분마다, Bearer CRON_SECRET 또는 관리자 로그인). 정한 가격에 닿은 알림만 바로 카톡.
// 장 밖(09:00 전, 15:40 뒤)·휴장일은 건너뜀. ?force=1: 시간 조건 무시 (시험), ?dry=1: 확인만 — 저장·카톡 없음
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  const force = req.nextUrl.searchParams.get("force") === "1";
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const now = new Date();
  const day = krxTradingDay(now);
  const kst = new Date(now.getTime() + 9 * 3600_000);
  const mins = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  if (!force && (!day.open || mins < 9 * 60 || mins > 15 * 60 + 40)) return NextResponse.json({ ok: true, skipped: !day.open ? day.reason : "market-closed" });
  const r = await runLiveAlerts(siteOrigin(req), Date.now(), dry);
  if (r.hits) console.info(`[price-alerts] hits=${r.hits} sent=${JSON.stringify(r.sent)}`);
  return NextResponse.json({ ok: true, ...r });
}

export const GET = POST;
