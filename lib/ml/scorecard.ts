// ML 성적표 (순수 함수): 예측한 날 D의 점수 → 실제 D+1 시가 매수 → D+5 종가 매도 수익률(그날 대상 평균 대비 초과)로 채점.
// 모델별(ML1·ML2·둘 평균) 상위·하위 10% 평균 초과수익과 '중간 종목보다 나은' 비율.
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { MlRecent, MlScoreSnapshot } from "@/lib/krx/snapshot";
import { eligible, tradingWindow } from "./trading";
import { orchestrate } from "./orchestrator";
import { crossDay, summarizeCross, type CrossDay } from "./crossCheck";
import { MODELS, RULE_VERSION, type Model } from "./consensus";
import { validRegime, type MarketRegime } from "./regime";
import { assess, basket, COST, type Assessment } from "./policy";
export { shadowReady } from "./orchestrator";

export const ROUND_TRIP_COST = COST;
export const SCORING_VERSION = 2;
type Prices = Map<string, KrxDailyRow>;
type Unavailable = "noEntry" | "noExit" | "missing";

const BASE = ["ml1", "ml2", "ens"] as const;
export const DEVELOPMENT = [...BASE, "ml3", "ml4"] as const;
export type ModelKey = typeof DEVELOPMENT[number];
export interface DayScore {
  challenges?: Partial<Record<Model, { version: string; value: number }>>;
  assessment?: Assessment;
  cross?: CrossDay;
  regime?: MarketRegime;
  basDd: string;
  n: number;
  excluded: Record<Unavailable, number>;
  versions: { ml1: string; ml2?: string; ml3?: string; ml4?: string };
  models: Partial<Record<ModelKey, { top: number; bottom: number; topHit: number; selected: number; topCount: number; bottomCount: number;
    upperHit?: number; lowerInTop?: number; lowerHit?: number }>>;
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

export function scoreOneDay(snap: MlScoreSnapshot, next: Prices[], development = false): DayScore | null {
  const panel = development ? orchestrate(snap, snap.basDd) : null;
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
  const positions = new Map<string, number>();
  if (development) {
    [...returns].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .forEach(([code], i) => positions.set(code, i + 1));
  }
  const tail = Math.floor(returns.size / 10);
  const measure = (m: ModelKey, picks: typeof rows, caution: typeof rows) => {
    const top = observed(picks), bot = observed(caution);
    if (!top.length || !bot.length) return;
    const lower = (r: typeof rows[number]) => (positions.get(r.code) ?? 0) > returns.size - tail;
    models[m] = { top: avg(top), bottom: avg(bot), topHit: top.filter(x => x > median).length / top.length,
      selected: k, topCount: top.length, bottomCount: bot.length,
      ...(development ? {
        upperHit: picks.filter(r => (positions.get(r.code) ?? Infinity) <= tail).length / top.length,
        lowerInTop: picks.filter(lower).length / top.length, lowerHit: caution.filter(lower).length / bot.length,
      } : {}) };
  };
  for (const [m, rank, score] of [["ml1", "rank", "p"], ["ml2", "rank2", "p2"], ["ens", "rankEns", "e"]] as const) {
    if (rows.some(r => !Number.isFinite(r[score]))) continue;
    // 명단은 진입·청산 가능 여부를 보기 전의 순위로 고정. 구버전 ML1에는 원래의 등급을 우선 사용.
    const graded = m === "ml1" && rows.some(r => r.g !== 0);
    const ranked = rows.every(r => r[rank] != null);
    const ord = [...rows].sort((a, b) => ranked ? a[rank]! - b[rank]! : b[score]! - a[score]!);
    measure(m, graded ? rows.filter(r => r.g === 1) : ord.slice(0, k), graded ? rows.filter(r => r.g === -1) : ord.slice(-k));
  }
  const versions: DayScore["versions"] = { ml1: snap.version, ml2: snap.inputs?.ml2Version };
  if (panel?.valid.ML3) {
    measure("ml3", rows.filter(r => r.rank3! <= k), rows.filter(r => r.rank3! > rows.length - k));
    versions.ml3 = snap.inputs!.ml3!.version;
  }
  if (panel?.valid.ML4) {
    // 상위 점수가 낮다는 이유로 위험군에 넣지 않는다. 하위 분류 점수가 높은 순서로 독립 선정.
    measure("ml4", rows.filter(r => r.rank4! <= k), rows.filter(r => r.risk4! <= k));
    versions.ml4 = snap.inputs!.ml4!.version;
  }
  const cross = panel && !panel.reason ? crossDay(panel.decisions, returns, mean, positions) : undefined;
  const regime = snap.inputs?.regime;
  const assessment = panel?.recorded ? assess(panel.decisions, new Map(rows.map(r => [r.code, r.rankEns!])),
    { market: regime, pause: panel.pause }, returns, mean, positions) : undefined;
  const challenges: DayScore["challenges"] = {};
  if (assessment && snap.challengers) {
    for (const name of MODELS) {
      const pick = snap.challengers[name];
      if (pick?.status !== "ok" || !pick.version || pick.version === panel?.versions[name] ||
        !/^\d{8}$/.test(pick.labelsThrough) || pick.labelsThrough >= snap.basDd ||
        pick.codes.length !== k || new Set(pick.codes).size !== k) continue;
      const b = basket(pick.codes, returns, mean, positions);
      const value = name === "ML4" ? b.lower : name === "ML3" ? b.upper : b.excess;
      const original = models[({ ML1: "ml1", ML2: "ml2", ML3: "ml3", ML4: "ml4" } as const)[name]];
      if (original && (name === "ML4" ? original.bottomCount : original.topCount) === k && b.n === k && value != null)
        challenges[name] = { version: pick.version, value };
    }
  }
  return { basDd: snap.basDd, n: returns.size, models, excluded, versions, ...(cross && { cross }),
    ...(assessment && { assessment }),
    ...(Object.keys(challenges).length && { challenges }),
    ...(development && validRegime(regime) && { regime }) };
}

export function summarize(days: DayScore[], development = false) {
  const out: Partial<Record<ModelKey, { days: number; top: number; topNet: number; bottom: number; spread: number; topHit: number; topWinDays: number;
    upperHit?: number; lowerInTop?: number; lowerHit?: number; topCount?: number }>> = {};
  for (const m of development ? DEVELOPMENT : BASE) {
    const ds = days.map((d) => d.models[m]).filter((x): x is NonNullable<typeof x> => !!x);
    if (!ds.length) continue;
    const mean = (f: (x: (typeof ds)[number]) => number) => ds.reduce((s, x) => s + f(x), 0) / ds.length;
    const top = mean(x => x.top);
    out[m] = { days: ds.length, top, topNet: top - ROUND_TRIP_COST, bottom: mean((x) => x.bottom), spread: mean((x) => x.top - x.bottom), topHit: mean((x) => x.topHit), topWinDays: ds.filter((x) => x.top > 0).length };
    if (development) Object.assign(out[m], { upperHit: mean(x => x.upperHit!), lowerInTop: mean(x => x.lowerInTop!),
      lowerHit: mean(x => x.lowerHit!), topCount: ds.reduce((n, x) => n + x.topCount, 0) });
  }
  return out;
}

function validateGroups(days: DayScore[]) {
  const vsMl2 = days.flatMap(d => {
    const picked = d.cross?.supported;
    return picked?.n && d.models.ml2 ? [picked.sum / picked.n - d.models.ml2.top] : [];
  });
  return { rule: RULE_VERSION, groups: summarizeCross(days.map(d => d.cross!)),
    vsMl2: vsMl2.length ? vsMl2.reduce((s, v) => s + v, 0) / vsMl2.length : null };
}

function marketGroups(common: DayScore[]) {
  const known = common.filter(d => d.regime);
  const groups = {
    up: known.filter(d => d.regime!.trend === "up"),
    flat: known.filter(d => d.regime!.trend === "flat"),
    down: known.filter(d => d.regime!.trend === "down"),
    high: known.filter(d => d.regime!.highVol),
    normal: known.filter(d => !d.regime!.highVol),
  };
  return Object.entries(groups).map(([key, days]) => ({
    key, dates: days.map(d => d.basDd), summary: summarize(days, true), validation: validateGroups(days),
  }));
}

export function comparison(days: DayScore[], development = false) {
  const keys = development ? DEVELOPMENT : BASE;
  const complete = days.filter(d => (!development || d.cross) &&
    keys.every(k => d.models[k] && (!development || k === "ens" || d.versions[k])));
  // 개발 탭은 마지막으로 채점된 완전한 버전 조합 하나만 비교한다.
  const common = development ? complete.filter(d => (["ml1", "ml2", "ml3", "ml4"] as const)
    .every(k => d.versions[k] === complete.at(-1)!.versions[k])) : complete;
  return { days: common, summary: summarize(common, development),
    ...(development && { validation: validateGroups(common), regimes: marketGroups(common) }) };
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
