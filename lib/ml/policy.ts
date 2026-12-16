import type { Decision } from "./consensus";
import type { MarketRegime } from "./regime";

// 운영, 비서, 과거 재생에서 하나의 규칙을 쓴다. Node 재생도 이 모듈을 직접 읽는다.
export const POLICY = 1;
export const REQUIRED = 60;
export const MIN_PAIRED = 40;
export const STATE_LABEL = { upper: "상위", lower: "주의", hold: "보류", neutral: "보통" } as const;
export const COST = 0.0025;
export const WHY = {
  data: "같은 날의 모델 순위나 시장 자료를 확인할 수 없어요.",
  dual: "ML4가 상위와 주의에 동시에 들어 방향이 불분명해요.",
  conflict: "모델의 상위 신호와 주의 신호가 엇갈려요.",
  weak: "순위 평균과 같은 방향으로 동의한 모델이 부족해요.",
  volatile: "고변동일에 ML1과 ML2가 함께 동의하지 않았어요.",
  trend: "같은 시장 추세에서 최근 상위 후보의 비용 후 초과수익이 양수가 아니에요.",
  neutral: "ML1·2 순위 평균이 상위와 하위 10% 사이예요.",
  agree: "순위 평균과 두 모델 이상의 판단이 일치하고 반대 신호가 없어요.",
} as const;

export type Verdict = { state: "upper" | "lower" | "hold" | "neutral"; why: keyof typeof WHY };
export type Market = Pick<MarketRegime, "trend" | "highVol">;
export type Context = { market?: Market; pause: boolean };
export interface Evidence {
  date: string;
  end: string;
  key: string;
  trend: Market["trend"];
  rawNet: number | null;
}

/** 휴지기에도 원 후보를 계속 채점해 재개 여부를 판단한다. 오늘 확정된 결과는 내일부터 쓴다. */
export function trendCheck(history: Evidence[], date: string, key: string, trend?: Market["trend"]) {
  const seen = new Set<string>();
  const recent = history.filter(d => {
    if (d.key !== key || d.trend !== trend || !(d.date < d.end && d.end < date) ||
      !Number.isFinite(d.rawNet) || seen.has(d.date)) return false;
    seen.add(d.date);
    return true;
  }).sort((a, b) => a.date.localeCompare(b.date)).slice(-20);
  const days = recent.length;
  const net = days ? recent.reduce((s, d) => s + d.rawNet!, 0) / days : null;
  return { days, net, pause: days >= 10 && net != null && net <= 0 };
}

export function verdict(d: Decision, rank: number | undefined, n: number, ctx: Context): Verdict {
  const hold = (why: keyof typeof WHY): Verdict => ({ state: "hold", why });
  if (!ctx.market || d.group === "incomplete" || rank == null || !Number.isInteger(rank) ||
    rank < 1 || rank > n || n < 50) return hold("data");
  if (d.both) return hold("dual");
  if (d.conflict) return hold("conflict");
  const k = Math.floor(n / 10);
  const side = rank <= k ? "upper" : rank > n - k ? "lower" : null;
  if (!side) return { state: "neutral", why: "neutral" };
  const same = d[side];
  const anchors = Number(same.includes("ML1")) + Number(same.includes("ML2"));
  if (same.length < 2 || !anchors || d[side === "upper" ? "lower" : "upper"].length) return hold("weak");
  if (ctx.market.highVol && anchors < 2) return hold("volatile");
  if (side === "upper" && ctx.pause) return hold("trend");
  return { state: side, why: "agree" };
}

export type Basket = {
  selected: number; n: number; net: number | null; excess: number | null;
  upper: number | null; lower: number | null;
};

/** 채점 불가 종목은 대체하지 않는다. 종목 비중은 명단 내 동일하고, 빈 명단의 성적은 null이다. */
export function basket(codes: string[], realized: ReadonlyMap<string, number>, mean: number,
  positions: ReadonlyMap<string, number>): Basket {
  let sum = 0, n = 0, upper = 0, lower = 0;
  const tail = Math.floor(realized.size / 10);
  for (const code of codes) {
    const r = realized.get(code), pos = positions.get(code);
    if (r == null || !Number.isFinite(r) || pos == null) continue;
    n++;
    sum += r;
    if (pos <= tail) upper++;
    if (pos > realized.size - tail) lower++;
  }
  const net = n ? sum / n - COST : null;
  return { selected: codes.length, n, net, excess: net == null ? null : net - mean,
    upper: n ? upper / n : null, lower: n ? lower / n : null };
}

export function assess(decisions: Decision[], ranks: Map<string, number>, ctx: Context,
  realized: ReadonlyMap<string, number>, mean: number, positions: ReadonlyMap<string, number>) {
  const n = decisions.length, k = Math.floor(n / 10);
  const lists = { ml1: [] as string[], equal: [] as string[], raw: [] as string[], upper: [] as string[], lower: [] as string[] };
  const holds: Partial<Record<Verdict["why"], number>> = {};
  for (const d of decisions) {
    const rank = ranks.get(d.code);
    if (d.upper.includes("ML1")) lists.ml1.push(d.code);
    if (rank != null && rank <= k) lists.equal.push(d.code);
    const result = verdict(d, rank, n, ctx);
    if (result.state === "upper" || result.state === "lower") lists[result.state].push(d.code);
    if (result.state === "upper" || result.why === "trend") lists.raw.push(d.code);
    if (result.state === "hold") holds[result.why] = (holds[result.why] ?? 0) + 1;
  }
  const score = (codes: string[]) => basket(codes, realized, mean, positions);
  return { n, holds, ml1: score(lists.ml1), equal: score(lists.equal), raw: score(lists.raw),
    upper: score(lists.upper), lower: score(lists.lower) };
}
export type Assessment = ReturnType<typeof assess>;
