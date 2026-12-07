// ML 성적표 (순수 함수): 예측한 날 D의 점수 → 실제 D+1 시가 매수 → D+5 종가 매도 수익률(그날 대상 평균 대비 초과)로 채점.
// 모델별(ML1·ML2·둘 평균) 상위·하위 10% 평균 초과수익과 '중간 종목보다 나은' 비율.
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { MlScoreSnapshot } from "@/lib/krx/snapshot";

export type ModelKey = "ml1" | "ml2" | "ens";
export interface DayScore {
  basDd: string;
  n: number;
  models: Partial<Record<ModelKey, { top: number; bottom: number; topHit: number }>>;
}

/** D+1 시가 → D+5 종가 수익률 (등락률을 이어 곱해 액면분할 등에도 안전). next: D+1..D+5 스냅샷 행 지도 */
export function realized(code: string, next: Map<string, KrxDailyRow>[]): number | null {
  const d1 = next[0]?.get(code);
  if (!d1 || !d1.open || d1.open <= 0 || !d1.close) return null;
  let r = d1.close / d1.open;
  for (let k = 1; k < next.length; k++) {
    const row = next[k].get(code);
    if (!row || !Number.isFinite(row.changePct)) return null;
    r *= 1 + row.changePct / 100;
  }
  return r - 1;
}

export function scoreOneDay(snap: MlScoreSnapshot, next: Map<string, KrxDailyRow>[]): DayScore | null {
  const rows = snap.rows.map((r) => ({ r, ret: realized(r.code, next) })).filter((x): x is { r: (typeof snap.rows)[number]; ret: number } => x.ret != null);
  if (rows.length < 50) return null;
  const mean = rows.reduce((s, x) => s + x.ret, 0) / rows.length;
  const sorted = rows.map((x) => x.ret).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const k = Math.max(1, Math.floor(rows.length * 0.1));
  const pick: Record<ModelKey, (r: (typeof snap.rows)[number]) => number | undefined> = { ml1: (r) => r.p, ml2: (r) => r.p2, ens: (r) => r.e };
  const models: DayScore["models"] = {};
  for (const m of ["ml1", "ml2", "ens"] as ModelKey[]) {
    if (rows.some((x) => pick[m](x.r) == null)) continue;
    const ord = [...rows].sort((a, b) => pick[m](b.r)! - pick[m](a.r)!);
    const top = ord.slice(0, k);
    const bot = ord.slice(-k);
    const avg = (xs: typeof rows) => xs.reduce((s, x) => s + x.ret - mean, 0) / xs.length;
    models[m] = { top: avg(top), bottom: avg(bot), topHit: top.filter((x) => x.ret > median).length / top.length };
  }
  return { basDd: snap.basDd, n: rows.length, models };
}

export function summarize(days: DayScore[]) {
  const out: Partial<Record<ModelKey, { days: number; top: number; bottom: number; spread: number; topHit: number; topWinDays: number }>> = {};
  for (const m of ["ml1", "ml2", "ens"] as ModelKey[]) {
    const ds = days.map((d) => d.models[m]).filter((x): x is NonNullable<typeof x> => !!x);
    if (!ds.length) continue;
    const mean = (f: (x: (typeof ds)[number]) => number) => ds.reduce((s, x) => s + f(x), 0) / ds.length;
    out[m] = { days: ds.length, top: mean((x) => x.top), bottom: mean((x) => x.bottom), spread: mean((x) => x.top - x.bottom), topHit: mean((x) => x.topHit), topWinDays: ds.filter((x) => x.top > 0).length };
  }
  return out;
}
