// ML 성적표 (순수 함수): 예측한 날 D의 점수 → 실제 D+1 시가 매수 → D+5 종가 매도 수익률(그날 대상 평균 대비 초과)로 채점.
// 모델별(ML1·ML2·둘 평균) 상위·하위 10% 평균 초과수익과 '중간 종목보다 나은' 비율.
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { MlRecent, MlScoreSnapshot } from "@/lib/krx/snapshot";
import { eligible, tradingWindow } from "./trading";

export const ROUND_TRIP_COST = 0.0025;
export const SCORING_VERSION = 2;
type Prices = Map<string, KrxDailyRow>;
type Unavailable = "noEntry" | "noExit" | "missing";

export type ModelKey = "ml1" | "ml2" | "ens";
export interface DayScore {
  basDd: string;
  n: number;
  excluded: Record<Unavailable, number>;
  versions: { ml1: string; ml2?: string };
  models: Partial<Record<ModelKey, { top: number; bottom: number; topHit: number; selected: number; topCount: number; bottomCount: number }>>;
}

/** D+1 시가 → D+5 종가 수익률 (등락률을 이어 곱해 액면분할 등에도 안전). next: D+1..D+5 스냅샷 행 지도 */
function outcome(code: string, next: Prices[]): number | Unavailable {
  if (next.length !== 5) return "missing";
  const d1 = next[0]?.get(code);
  if (!d1 || d1.open == null || !Number.isFinite(d1.open) || !(d1.close > 0)) return "missing";
  if (d1.open <= 0 || d1.volume === 0) return "noEntry";
  let r = d1.close / d1.open;
  for (let k = 1; k < next.length; k++) {
    const row = next[k].get(code);
    if (!row || !Number.isFinite(row.changePct) || row.changePct <= -100 || !(row.close > 0)) return "missing";
    if (k === 4 && (row.open === 0 || row.volume === 0)) return "noExit";
    r *= 1 + row.changePct / 100;
  }
  return Number.isFinite(r) ? r - 1 : "missing";
}

export function realized(code: string, next: Prices[]): number | null {
  const value = outcome(code, next);
  return typeof value === "number" ? value : null;
}

export function scoreOneDay(snap: MlScoreSnapshot, next: Map<string, KrxDailyRow>[]): DayScore | null {
  const excluded = { noEntry: 0, noExit: 0, missing: 0 };
  const rows = snap.rows;
  const returns = new Map<string, number>();
  for (const r of rows) {
    const ret = outcome(r.code, next);
    if (typeof ret === "number") returns.set(r.code, ret);
    else excluded[ret]++;
  }
  if (returns.size < 50) return null;
  const sorted = [...returns.values()].sort((a, b) => a - b);
  const mean = sorted.reduce((s, x) => s + x, 0) / sorted.length;
  const median = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  const k = Math.max(1, Math.floor(rows.length * 0.1));
  const observed = (group: typeof rows) => group.map(r => returns.get(r.code)).filter((v): v is number => v != null);
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x - mean, 0) / xs.length;
  const models: DayScore["models"] = {};
  for (const [m, rank, score] of [["ml1", "rank", "p"], ["ml2", "rank2", "p2"], ["ens", "rankEns", "e"]] as const) {
    if (rows.some(r => !Number.isFinite(r[score]))) continue;
    // 명단은 진입·청산 가능 여부를 보기 전의 순위로 고정. 구버전 ML1에는 원래의 등급을 우선 사용.
    const graded = m === "ml1" && rows.some(r => r.g !== 0);
    const ranked = rows.every(r => r[rank] != null);
    const ord = [...rows].sort((a, b) => ranked ? a[rank]! - b[rank]! : b[score]! - a[score]!);
    const top = observed(graded ? rows.filter(r => r.g === 1) : ord.slice(0, k));
    const bot = observed(graded ? rows.filter(r => r.g === -1) : ord.slice(-k));
    if (!top.length || !bot.length) continue;
    models[m] = { top: avg(top), bottom: avg(bot), topHit: top.filter(x => x > median).length / top.length,
      selected: k, topCount: top.length, bottomCount: bot.length };
  }
  return { basDd: snap.basDd, n: returns.size, models, excluded, versions: { ml1: snap.version, ml2: snap.inputs?.ml2Version } };
}

export function summarize(days: DayScore[]) {
  const out: Partial<Record<ModelKey, { days: number; top: number; topNet: number; bottom: number; spread: number; topHit: number; topWinDays: number }>> = {};
  for (const m of ["ml1", "ml2", "ens"] as ModelKey[]) {
    const ds = days.map((d) => d.models[m]).filter((x): x is NonNullable<typeof x> => !!x);
    if (!ds.length) continue;
    const mean = (f: (x: (typeof ds)[number]) => number) => ds.reduce((s, x) => s + f(x), 0) / ds.length;
    const top = mean(x => x.top);
    out[m] = { days: ds.length, top, topNet: top - ROUND_TRIP_COST, bottom: mean((x) => x.bottom), spread: mean((x) => x.top - x.bottom), topHit: mean((x) => x.topHit), topWinDays: ds.filter((x) => x.top > 0).length };
  }
  return out;
}

export function comparison(days: DayScore[]) {
  const common = days.filter(d => d.models.ml1 && d.models.ml2 && d.models.ens);
  return { days: common, summary: summarize(common) };
}

/**
 * 최근 n번 예측의 ML1 성적 (5일이 지난 것만). prices: 오래된 → 최근 시세 스냅샷, mlDays: ML 점수가 있는 날짜들
 */
export async function recentMl1(
  prices: { basDd: string; rows: KrxDailyRow[] }[],
  mlDays: string[],
  load: (dd: string) => Promise<MlScoreSnapshot | null>,
  n = 10
): Promise<MlRecent | null> {
  const idx = new Map(prices.map((p, i) => [p.basDd, i]));
  const maps = new Map<number, Map<string, KrxDailyRow>>();
  const mapOf = (i: number) => {
    if (!maps.has(i)) maps.set(i, new Map(prices[i].rows.map((r) => [r.code, r])));
    return maps.get(i)!;
  };
  const days: DayScore[] = [];
  for (const d of [...mlDays].sort().reverse()) {
    const i = idx.get(d);
    if (i == null || i + 5 >= prices.length) continue;
    const expected = tradingWindow(d, 5);
    if (expected.length !== 5 || expected.some((dd, j) => prices[i + j + 1].basDd !== dd)) continue;
    const snap = await load(d);
    if (!snap || snap.basDd !== d || !eligible(snap)) continue;
    const s = scoreOneDay(snap, [1, 2, 3, 4, 5].map((k) => mapOf(i + k)));
    if (s?.models.ml1) days.push(s);
    if (days.length >= n) break;
  }
  const m = summarize(days).ml1;
  if (!m) return null;
  return { scoringVersion: SCORING_VERSION, from: days[days.length - 1].basDd, to: days[0].basDd, days: m.days, top: m.top, bottom: m.bottom, topHit: m.topHit, savedAt: Date.now() };
}
