import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { loadMlScores, loadSnapshot, mlDates, priceDates } from "@/lib/krx/snapshot";
import { developmentDay } from "@/lib/ml/development";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403, headers });
  const [dates, prices] = await Promise.all([mlDates(), priceDates()]);
  const date = req.nextUrl.searchParams.get("d") ?? dates.at(-1);
  const info = { dates: dates.slice(-30).reverse(), lastPrice: prices.at(-1) ?? null };
  if (date === undefined) return NextResponse.json({ ...info, day: null }, { headers });
  if (!dates.includes(date)) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404, headers });
  const [snap, quotes] = await Promise.all([loadMlScores(date), loadSnapshot(date)]);
  if (snap?.basDd !== date) return NextResponse.json({ error: { code: "UNAVAILABLE" } }, { status: 503, headers });
  return NextResponse.json({ ...info, day: developmentDay(snap, quotes) }, { headers });
}
