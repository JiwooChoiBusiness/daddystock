import { NextResponse } from "next/server";
import { loadFlowSnapshot, loadIndexSnapshot, loadSnapshot } from "@/lib/krx/snapshot";
import { summarizeToday } from "@/lib/market/today";

// 홈 '오늘 장' 카드: 마지막 거래일의 지수·오른/내린 종목 수·외국인·기관 순매수 상위
export async function GET() {
  const prices = await loadSnapshot();
  if (!prices) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  const [flows, index] = await Promise.all([loadFlowSnapshot(prices.basDd).catch(() => null), loadIndexSnapshot(prices.basDd).catch(() => null)]);
  return NextResponse.json(summarizeToday(prices, flows, index), { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" } });
}
