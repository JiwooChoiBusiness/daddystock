import { NextRequest, NextResponse } from "next/server";
import { currentAccount, isAdminRequest } from "@/lib/auth/current";
import { loadMlScores, loadSnapshot, mlDates, priceDates } from "@/lib/krx/snapshot";
import { scoreOneDay, summarize, type DayScore } from "@/lib/ml/scorecard";
import type { KrxDailyRow } from "@/lib/krx/openapi";

// ML 성적표 (관리자 전용): 예측한 날마다 상위·하위 10%의 실제 5일 성과 — ML1(운영) · ML2(그림자) · 둘 평균
export const maxDuration = 60;
const FROM = "20261121"; // ML1·ML2 모두 학습 이후 (처음 보는 기간)

export async function GET(req: NextRequest) {
  const admin = isAdminRequest(req) || (await currentAccount(req))?.role === "admin";
  if (!admin) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });

  const [mls, prices] = await Promise.all([mlDates(), priceDates()]);
  const cache = new Map<string, Promise<Map<string, KrxDailyRow> | null>>();
  const rowsOf = (dd: string) => {
    if (!cache.has(dd)) cache.set(dd, loadSnapshot(dd).then((s) => (s ? new Map(s.rows.map((r) => [r.code, r])) : null)));
    return cache.get(dd)!;
  };
  const days: DayScore[] = [];
  const pending: string[] = [];
  for (const d of mls.filter((x) => x >= FROM)) {
    const i = prices.indexOf(d);
    const next = i >= 0 ? prices.slice(i + 1, i + 6) : [];
    if (next.length < 5) {
      pending.push(d);
      continue;
    }
    const [snap, ...maps] = await Promise.all([loadMlScores(d), ...next.map(rowsOf)]);
    if (!snap || maps.some((m) => !m)) continue;
    const s = scoreOneDay(snap, maps as Map<string, KrxDailyRow>[]);
    if (s) days.push(s);
  }
  return NextResponse.json({ from: FROM, days, pending, summary: summarize(days) }, { headers: { "Cache-Control": "no-store" } });
}
