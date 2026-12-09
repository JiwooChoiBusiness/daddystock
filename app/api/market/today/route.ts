import { NextResponse } from "next/server";
import { loadDerived, loadFlowSnapshot, loadIndexSnapshot, loadSnapshot, loadStockMeta } from "@/lib/krx/snapshot";
import { summarizeToday } from "@/lib/market/today";

// 홈 '마감 시황' 카드: 마지막 거래일의 지수·오른/내린 종목 수·상한가·신고가·투자자별 순매수·업종·많이 산 종목
export async function GET() {
  const prices = await loadSnapshot();
  if (!prices) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  const [flows, index, derived, meta] = await Promise.all([
    loadFlowSnapshot(prices.basDd).catch(() => null),
    loadIndexSnapshot(prices.basDd).catch(() => null),
    loadDerived(prices.basDd).catch(() => null),
    loadStockMeta().catch(() => null),
  ]);
  return NextResponse.json(summarizeToday(prices, flows, index, derived, meta), { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" } });
}
