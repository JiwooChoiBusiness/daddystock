import { NextRequest, NextResponse } from "next/server";
import { loadMlScores } from "@/lib/krx/snapshot";

// 화면용 ML 등급 (확률은 내보내지 않음): ?d=YYYYMMDD (없으면 최신), ?code=6자리 (한 종목)
export async function GET(req: NextRequest) {
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  const code = req.nextUrl.searchParams.get("code");
  const snap = (await loadMlScores(d)) ?? (d ? await loadMlScores() : null);
  if (!snap) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  const rows = code ? snap.rows.filter((r) => r.code === code) : snap.rows;
  return NextResponse.json(
    { basDd: snap.basDd, version: snap.version, grades: Object.fromEntries(rows.filter((r) => r.g !== 0).map((r) => [r.code, r.g])), scored: snap.rows.length },
    { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=86400" } }
  );
}
