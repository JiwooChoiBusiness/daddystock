import type { MlScoreSnapshot } from "@/lib/krx/snapshot";
import type { DayScore } from "./scorecard";
import { modelKey, orchestrate } from "./orchestrator";
import { COST, POLICY, REQUIRED, MIN_PAIRED, trendCheck, type Assessment, type Evidence } from "./policy";
import { beforeEntry, tradingWindow } from "./trading";
import { MODELS, type Model as Name } from "./consensus";
import { FACT_KEYS } from "./explain";

type Inputs = { count: number; mean1: number; mean2: number; volatility: number[] };
export type AuditDay = Evidence & {
  basDd: string;
  sourceAt: number;
  quality: Inputs;
  result: Assessment;
  metrics: Record<Name, number>;
  live: boolean;
  challenges?: DayScore["challenges"];
};
export interface Operation {
  version: number;
  date: string;
  key: string;
  mode: "shadow" | "live" | "baseline";
  issues: string[];
  days: number;
  lastEnd: string | null;
  trend: ReturnType<typeof trendCheck>;
  drift: string[];
  retrain: Name[];
  metrics: Partial<Record<Name, number>>;
  candidates: Partial<Record<Name, { version: string; status: string; days: number; gap: number | null }>>;
  summary: {
    paired: number; net: number | null; excess: number | null; vsMl1: number | null;
    vsEqual: number | null; lower: number | null; warnings: number | null; coverage: number | null;
  };
}

const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
function inputs(snap: MlScoreSnapshot): Inputs {
  const column = FACT_KEYS.indexOf("vol20");
  const counts = [0, 0, 0, 0, 0];
  for (const r of snap.rows) {
    const value = r.f?.[column];
    const bin = value == null || !Number.isFinite(value) ? 4 : value < .01 ? 0 : value < .02 ? 1 : value < .04 ? 2 : 3;
    counts[bin]++;
  }
  return { count: snap.rows.length, mean1: mean(snap.rows.map(r => r.p))!, mean2: mean(snap.rows.map(r => r.p2!))!,
    volatility: counts.map(n => n / Math.max(1, snap.rows.length)) };
}

export function auditDay(snap: MlScoreSnapshot, score: DayScore): AuditDay | null {
  const { models: m, assessment: result, regime } = score;
  const end = tradingWindow(snap.basDd, 5)[4];
  if (!result || !regime || !end || score.basDd !== snap.basDd || !m.ml1 || !m.ml2 || !m.ml3 || !m.ml4 ||
      m.ml3.upperHit == null || m.ml4.lowerHit == null) return null;
  // ML3는 실제 상위, ML4는 주의 적중률로 감시한다.
  const metrics = { ML1: m.ml1.top - COST, ML2: m.ml2.top - COST, ML3: m.ml3.upperHit, ML4: m.ml4.lowerHit };
  if (!Object.values(metrics).every(Number.isFinite)) return null;
  return { basDd: snap.basDd, date: snap.basDd, end, key: modelKey(snap), trend: regime.trend,
    rawNet: result.raw.excess, sourceAt: snap.savedAt, quality: inputs(snap), result, metrics,
    live: snap.operation?.mode === "live", challenges: score.challenges };
}

function health(days: AuditDay[], current: Inputs) {
  const recent = days.slice(-20);
  const metrics: Operation["metrics"] = {};
  const retrain: Name[] = [], drift: string[] = [];
  if (recent.length) {
    for (const m of MODELS) {
      const values = recent.map(d => d.metrics[m]);
      metrics[m] = mean(values)!;
      const floor = m === "ML1" || m === "ML2" ? 0 : 0.10;
      if (values.length === 20 && mean(values.slice(0, 10))! <= floor && mean(values.slice(10))! <= floor)
        retrain.push(m);
    }
  }
  if (recent.length === 20) {
    // 결측도 하나의 구간으로 두고 분포 전체의 총변동거리를 비교한다.
    const distance = current.volatility.reduce((sum, mass, i) =>
      sum + Math.abs(mass - mean(recent.map(d => d.quality.volatility[i]))!), 0) / 2;
    if (distance >= .25) drift.push("20일 변동성 분포 25%p 이상 변화");
    for (const k of ["count", "mean1", "mean2"] as const) {
      const ref = mean(recent.map(d => d.quality[k]))!;
      if (Math.abs(current[k] - ref) >= (k === "count" ? ref * 0.3 : 0.05))
        drift.push({ count: "대상 수 30% 이상 변화", mean1: "ML1 평균 점수 0.05 이상 변화", mean2: "ML2 평균 점수 0.05 이상 변화" }[k]);
    }
  }
  return { drift, retrain, metrics };
}

/** 신호가 있는 같은 날끼리만 비교한다. 누락과 보류는 0% 수익으로 간주하지 않는다. */
function compare(days: AuditDay[], issues: string[]): Operation["summary"] {
  const pairs = days.filter(({ result: r }) => r.upper.n && r.ml1.n && r.equal.n);
  const warnings = days.filter(d => d.result.lower.n);
  const selected = days.reduce((s, d) => s + d.result.upper.selected + d.result.lower.selected, 0);
  const observed = days.reduce((s, d) => s + d.result.upper.n + d.result.lower.n, 0);
  const summary = {
    paired: pairs.length, coverage: selected ? observed / selected : null,
    net: mean(pairs.map(d => d.result.upper.net!)),
    excess: mean(pairs.map(d => d.result.upper.excess!)),
    vsMl1: mean(pairs.map(d => d.result.upper.net! - d.result.ml1.net!)),
    vsEqual: mean(pairs.map(d => d.result.upper.net! - d.result.equal.net!)),
    lower: mean(pairs.map(d => d.result.upper.lower!)),
    warnings: mean(warnings.map(d => d.result.lower.lower!)),
  };
  if (days.length < REQUIRED) issues.push("동일 버전 실전 성적 수집 중");
  if (pairs.length < MIN_PAIRED || warnings.length < MIN_PAIRED) issues.push("상위 또는 주의 채점일 부족");
  if (summary.coverage == null || summary.coverage < 0.98) issues.push("종합 명단 채점률 98% 미만");
  if (pairs.length >= MIN_PAIRED) {
    if (![summary.net, summary.excess, summary.vsMl1, summary.vsEqual].every(v => v != null && v > 0))
      issues.push("비용 후 수익 또는 비교 우위 부족");
    if (!(summary.lower! <= mean(pairs.map(d => d.result.ml1.lower!))!)) issues.push("실제 하위 편입률 증가");
    // 보유 기간이 겹치지 않는 다섯 시작일에서 모두 ML1을 이겨야 한다.
    const gaps = days.map(d => d.result.upper.n && d.result.ml1.n ? d.result.upper.net! - d.result.ml1.net! : null);
    const stable = Array.from({ length: 5 }, (_, j) => gaps.filter((x, i): x is number => i % 5 === j && x != null))
      .every(xs => xs.length >= 5 && mean(xs)! > 0);
    if (!stable) issues.push("5거래일 간격 비교 불안정");
  }
  if (warnings.length >= MIN_PAIRED && !(summary.warnings! > 0.10)) issues.push("주의 적중률 부족");
  return summary;
}

export function operation(snap: MlScoreSnapshot, history: AuditDay[], failure?: string, force = false): Operation {
  const date = snap.basDd, key = modelKey(snap);
  const calendar = tradingWindow(date, REQUIRED + 6, true);
  const index = new Map(history.map(d => [d.date, d]));
  const days: AuditDay[] = [];
  // t-6의 신호는 t-1에 확정된다. 날짜가 빠지거나 버전이 달라지면 연속 기록을 다시 센다.
  for (let i = 0; i < calendar.length - 6; i++) {
    const d = index.get(calendar[i]);
    if (!d || d.date !== d.basDd || d.key !== key || d.end !== calendar[i + 5] || d.end >= date ||
      !beforeEntry(d.date, d.sourceAt) || !MODELS.every(m => Number.isFinite(d.metrics?.[m])) ||
      ![d.quality?.count, d.quality?.mean1, d.quality?.mean2].every(Number.isFinite) ||
      d.quality.volatility?.length !== 5 || !d.quality.volatility.every(Number.isFinite)) days.length = 0;
    else days.push(d);
  }
  const panel = orchestrate(snap, date, []);
  const issues: string[] = [];
  if (!panel.ready) issues.push(panel.reason ?? "순위 평균 또는 시장 자료 미확인");
  if (failure) issues.push(failure);
  if (force) issues.push("관리자 ML1 고정");
  const trend = trendCheck(days, date, key, snap.inputs?.regime?.trend);
  const checks = health(days, inputs(snap));
  const candidates: Operation["candidates"] = {};
  for (const name of MODELS) {
    const pick = snap.challengers?.[name];
    if (!pick) continue;
    const gaps = days.flatMap(d => {
      const x = d.challenges?.[name];
      return x && x.version === pick.version && Number.isFinite(x.value) ? [x.value - d.metrics[name]] : [];
    });
    candidates[name] = { version: pick.version, status: pick.status, days: gaps.length, gap: mean(gaps) };
  }
  const summary = compare(days, issues);
  issues.push(...checks.drift);
  if (checks.retrain.length) issues.push("모델 성능 저하 검토");
  const mode = !issues.length ? "live" : force || failure || !panel.ready || checks.drift.length ||
    checks.retrain.length || days.some(d => d.live) ? "baseline" : "shadow";
  return { version: POLICY, date, key, mode, issues, days: days.length, lastEnd: days.at(-1)?.end ?? null,
    trend, ...checks, summary, candidates };
}
