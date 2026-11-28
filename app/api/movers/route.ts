import { NextRequest, NextResponse } from "next/server";
import { loadSnapshot } from "@/lib/krx/snapshot";

// 카톡 [전체 보기] 화면용 — 저장된 KRX 일별 시세 스냅샷 (공개 시장 데이터)
export async function GET(req: NextRequest) {
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  const snapshot = await loadSnapshot(d);
  if (!snapshot) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  return NextResponse.json(snapshot, {
    headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" },
  });
}
