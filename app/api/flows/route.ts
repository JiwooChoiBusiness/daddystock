import { NextRequest, NextResponse } from "next/server";
import { HISTORY_DAYS } from "@/lib/krx/movers";
import { loadRecentFlowSnapshots, loadSnapshot } from "@/lib/krx/snapshot";

// 연속 순매수·순매도 대시보드용 — 기준일(d) 이하 최근 최대 5거래일 투자자별 순매수 + 마지막 날 시세 (공개 시장 데이터)
export async function GET(req: NextRequest) {
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  const days = await loadRecentFlowSnapshots(HISTORY_DAYS, d);
  if (days.length === 0) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  const prices = await loadSnapshot(days[days.length - 1].basDd);
  return NextResponse.json(
    { days, prices: prices?.rows ?? null },
    { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=86400" } }
  );
}
