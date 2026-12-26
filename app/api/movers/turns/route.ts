import { NextRequest, NextResponse } from "next/server";
import { alignedLeg, TURN_MIN_TRADE_VALUE } from "@/lib/krx/turns";
import { turnDate, turnsFor } from "@/lib/krx/turnStore";

// 지표 전환 탭용: OBV·MACD의 마지막 화살표가 둘 다 ▲인 종목과 오늘 꺾여서 빠진 종목 (공개 시장 데이터)
export const maxDuration = 60; // 저녁 크론 전에 처음 열면 260일을 읽어 계산

export async function GET(req: NextRequest) {
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  if (d && !/^\d{8}$/.test(d)) return NextResponse.json({ error: { code: "INVALID_DATE" } }, { status: 400 });
  const dd = await turnDate(d);
  const snap = dd ? await turnsFor(dd) : null;
  if (!snap) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  const rows = snap.rows.filter((r) => r.tradeValue >= TURN_MIN_TRADE_VALUE && (alignedLeg(r) || r.left));
  return NextResponse.json(
    { basDd: snap.basDd, rows },
    { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=86400" } }
  );
}
