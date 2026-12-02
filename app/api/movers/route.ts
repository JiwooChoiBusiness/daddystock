import { NextRequest, NextResponse } from "next/server";
import { loadRecentSnapshots } from "@/lib/krx/snapshot";
import { HISTORY_DAYS } from "@/lib/krx/movers";

// 연속 상승·하락 대시보드용 — 기준일(d) 이하 최근 최대 5거래일 KRX 시세 스냅샷 (공개 시장 데이터)
// 일수 선택(2~5일)과 실제 연속 일수 계산은 화면에서 한다.
export async function GET(req: NextRequest) {
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  const days = await loadRecentSnapshots(HISTORY_DAYS, d);
  if (days.length === 0) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  return NextResponse.json(
    { days },
    { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=86400" } }
  );
}
