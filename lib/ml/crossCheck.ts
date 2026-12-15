import type { Decision, Group, Model } from "./consensus";

export const PAIRS = [
  ["ML1", "ML2"], ["ML1", "ML3"], ["ML1", "ML4"], ["ML2", "ML3"], ["ML2", "ML4"], ["ML3", "ML4"],
] as const satisfies readonly (readonly [Model, Model])[];
export const DIRECTIONS = ["upper", "lower", "conflict"] as const;
export const CHECK_GROUPS = ["upper", "lower", "conflict", "both", "singleUpper", "singleLower", "neutral"] as const;
export const RANK_GROUPS = {
  ml3All: "ML3 상위 전체", supported: "ML1 또는 ML2도 상위", flagged: "ML4 주의", rest: "나머지",
} as const;
type PairDirection = typeof DIRECTIONS[number];
type Key = Exclude<Group, "incomplete"> | keyof typeof RANK_GROUPS | `${number}-${PairDirection}`;
export type CrossDay = Partial<Record<Key, { selected: number; n: number; sum: number; upper: number; lower: number }>>;
export type CrossSummary = Partial<Record<Key, {
  selected: number; n: number; days: number; excess: number | null; upper: number | null; lower: number | null;
  vsMl3?: number;
}>>;

export function rankGroup(d: Decision) {
  if (d.group === "incomplete" || !d.upper.includes("ML3")) return null;
  if (d.lower.includes("ML4")) return "flagged";
  if (!d.lower.length && (d.upper.includes("ML1") || d.upper.includes("ML2"))) return "supported";
  return "rest";
}

/** 모델 쌍은 제3의 모델과 무관하게 비교한다. ML4가 양쪽인 날에는 ML4가 포함된 쌍만 보류한다. */
export function memberships(d: Decision): Key[] {
  if (d.group === "incomplete") return [];
  const keys: Key[] = [d.group];
  const up = (m: Model) => d.upper.includes(m), down = (m: Model) => d.lower.includes(m);
  const rank = rankGroup(d);
  if (rank) keys.push("ml3All", rank);
  PAIRS.forEach(([a, b], i) => {
    if (d.both && b === "ML4") return;
    if (up(a) && up(b)) keys.push(`${i}-upper`);
    else if (down(a) && down(b)) keys.push(`${i}-lower`);
    else if ((up(a) && down(b)) || (down(a) && up(b))) keys.push(`${i}-conflict`);
  });
  return keys;
}

/** 당일 정한 명단과 이후 확정된 수익률을 코드로 연결한다. 결측을 0으로 채우거나 차순위로 교체하지 않는다. */
export function crossDay(decisions: Decision[], realized: ReadonlyMap<string, number>, mean: number,
  positions: ReadonlyMap<string, number>): CrossDay {
  const out: CrossDay = {};
  const tail = Math.floor(realized.size / 10);
  for (const d of decisions) {
    const keys = memberships(d);
    const ret = realized.get(d.code), pos = positions.get(d.code);
    for (const key of keys) {
      const s = out[key] ??= { selected: 0, n: 0, sum: 0, upper: 0, lower: 0 };
      s.selected++;
      if (ret == null || pos == null) continue;
      s.n++;
      s.sum += ret - mean;
      if (pos <= tail) s.upper++;
      if (pos > realized.size - tail) s.lower++;
    }
  }
  return out;
}

/** 한 날짜에 종목이 몰려도 일별 가중치는 같다. 결과가 없는 날짜의 지표는 평균에서 제외한다. */
export function summarizeCross(days: CrossDay[]): CrossSummary {
  const out: CrossSummary = {};
  const keys = new Set(days.flatMap(d => Object.keys(d) as Key[]));
  for (const key of keys) {
    let n = 0, selected = 0, count = 0, excess = 0, upper = 0, lower = 0, difference = 0, paired = 0;
    for (const day of days) {
      const s = day[key];
      if (!s) continue;
      selected += s.selected;
      if (!s.n) continue;
      count++;
      n += s.n;
      excess += s.sum / s.n;
      upper += s.upper / s.n;
      lower += s.lower / s.n;
      const base = day.ml3All;
      if ((key === "supported" || key === "flagged" || key === "rest") && base?.n) {
        difference += s.sum / s.n - base.sum / base.n;
        paired++;
      }
    }
    out[key] = { selected, n, days: count, excess: count ? excess / count : null,
      upper: count ? upper / count : null, lower: count ? lower / count : null,
      ...(paired ? { vsMl3: difference / paired } : {}) };
  }
  return out;
}
