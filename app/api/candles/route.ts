import { NextRequest, NextResponse } from "next/server";
import { loadCtx } from "@/lib/assistant/tools";

// 미니 봉 차트용: 종목들의 최근 n거래일 시가·고가·저가·종가 (이미 모아 둔 KRX 일봉, AI 안 씀). ?codes=005930,000660&n=8
// &dates=1 이면 봉마다 날짜(YYYYMMDD)를 다섯 번째로 붙임 (모의 계좌 보유 종목: 산 날 표시용)
export async function GET(req: NextRequest) {
  const codes = (req.nextUrl.searchParams.get("codes") ?? "")
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[0-9A-Z]{6}$/.test(c))
    .slice(0, 30);
  const n = Math.min(60, Math.max(3, Number(req.nextUrl.searchParams.get("n")) || 8)); // 60: 차트 모양 찾기 정확도 점검(관리자)용
  if (!codes.length) return NextResponse.json({ candles: {} });
  const ctx = await loadCtx();
  const days = ctx.longDays ? await ctx.longDays(n) : ctx.days.slice(-n);
  const want = new Set(codes);
  const withDates = req.nextUrl.searchParams.get("dates") === "1";
  const candles: Record<string, (number | string)[][]> = {};
  for (const d of days) {
    for (const r of d.rows) {
      if (!want.has(r.code) || !r.close) continue;
      const o = r.open || r.close;
      const bar: (number | string)[] = [o, r.high || Math.max(o, r.close), r.low || Math.min(o, r.close), r.close];
      if (withDates) bar.push(d.basDd);
      (candles[r.code] ??= []).push(bar);
    }
  }
  return NextResponse.json({ basDd: days.at(-1)?.basDd, candles }, { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" } });
}
