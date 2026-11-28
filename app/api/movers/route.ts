import { NextRequest, NextResponse } from "next/server";
import { loadRecentSnapshots } from "@/lib/krx/snapshot";
import { MAX_STREAK } from "@/lib/krx/movers";

// 카톡 [전체 보기] 화면용 — 기준일(d) 이하 최근 n개 거래일 KRX 시세 스냅샷 (공개 시장 데이터)
export async function GET(req: NextRequest) {
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  const n = Math.min(MAX_STREAK, Math.max(2, Number(req.nextUrl.searchParams.get("n")) || 2));
  const days = await loadRecentSnapshots(n, d);
  if (days.length === 0) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  return NextResponse.json(
    { days },
    { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } }
  );
}
