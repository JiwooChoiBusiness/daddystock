import { NextRequest, NextResponse } from "next/server";
import { currentAccount, isAdminRequest } from "@/lib/auth/current";
import { loadMlScores, loadSnapshot, mlDates, priceDates } from "@/lib/krx/snapshot";
import { comparison, ROUND_TRIP_COST, scoreOneDay, SCORING_VERSION, type DayScore } from "@/lib/ml/scorecard";
import { eligible, tradingWindow } from "@/lib/ml/trading";
import type { KrxDailyRow } from "@/lib/krx/openapi";

// 관리자 성적표. ML3·4 포함 보기에서만 같은 발표본의 모델별 상호 검증을 함께 제공한다.
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const admin = isAdminRequest(req) || (await currentAccount(req))?.role === "admin";
  if (!admin) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });

  const [mls, prices] = await Promise.all([mlDates(), priceDates()]);
  const development = req.nextUrl.searchParams.get("view") === "development";
  const cache = new Map<string, Promise<Map<string, KrxDailyRow> | null>>();
  const rowsOf = (dd: string) => {
    if (!cache.has(dd)) cache.set(dd, loadSnapshot(dd).then((s) => (s?.basDd === dd && s.final !== false ? new Map(s.rows.map((r) => [r.code, r])) : null)));
    return cache.get(dd)!;
  };
  const days: DayScore[] = [];
  const pending: string[] = [];
  const excluded = { unverified: 0, missingPrices: 0, insufficient: 0, incompleteModels: 0 };
  const available = new Set(prices);
  for (const d of development ? mls.slice(-30) : mls) {
    const next = tradingWindow(d, 5);
    if (next.length !== 5 || d < prices[0]) {
      excluded.missingPrices++;
      continue;
    }
    const snap = await loadMlScores(d);
    if (!snap || snap.basDd !== d || !eligible(snap)) {
      excluded.unverified++;
      continue;
    }
    if (development && (snap.inputs?.ml3?.status !== "ok" || snap.inputs.ml4?.status !== "ok" || !snap.inputs.ml2Version)) {
      excluded.incompleteModels++;
      continue;
    }
    if (!prices.length || next[4] > prices[prices.length - 1]) {
      pending.push(d);
      continue;
    }
    if (next.some(dd => !available.has(dd))) {
      excluded.missingPrices++;
      continue;
    }
    const maps = await Promise.all(next.map(rowsOf));
    if (maps.some(m => !m)) {
      excluded.missingPrices++;
      continue;
    }
    const s = scoreOneDay(snap, maps as Map<string, KrxDailyRow>[], development);
    if (s) days.push(s);
    else excluded.insufficient++;
  }
  const result = comparison(days, development);
  excluded.incompleteModels += days.length - result.days.length;
  // 일별 중간 집계는 서버에서만 사용하고 화면에는 공통 기간의 요약만 보낸다.
  const shown = result.days.map(({ cross, assessment, challenges, ...day }) => {
    void cross; void assessment; void challenges;
    return day;
  });
  return NextResponse.json({ from: result.days[0]?.basDd ?? null, ...result, days: shown, pending, excluded,
    cost: ROUND_TRIP_COST, scoringVersion: SCORING_VERSION }, { headers: { "Cache-Control": "no-store" } });
}
