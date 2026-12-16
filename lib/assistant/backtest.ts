import { ruleText } from "@/lib/lab/ai";
import { runBulk } from "@/lib/lab/bulk";
import { loadUniverseBars, type Universe } from "@/lib/lab/data";
import { FLOW_VARS, INDEX_VARS, parse, varsOf, type Bars } from "@/lib/lab/formula";
import { checkRule, COST_PCT, type Rule } from "@/lib/lab/sim";
import type { Parameters } from "./methods";
import type { Ctx } from "./tools";
import { observed, source, type Execution } from "./trace";
import { completeDates } from "./dates";

export type StrategyTarget = { universe: Exclude<Universe, "codes"> } | { universe: "codes"; codes: string[] };
export interface StrategyReport {
  target: StrategyTarget;
  rule: Rule;
  ruleText: string;
  from: string;
  to: string;
  stocks: number;
  excluded: number;
  trades: number;
  wins: number;
  entryDates: number;
  winRate: number | null;
  avgReturnPct: number | null;
  medianReturnPct: number | null;
  worstReturnPct: number | null;
  roundTripCostPct: number;
  minTrades: number;
  /**
   * 같은 기간 '그냥 들고 있었을 때'와 비교 (2026-12-16). 실험실 엔진(runBulk)이 종목마다 계산한 값의 평균 -
   * 전략: 비용 반영, 아직 들고 있는 건 마지막 종가로 평가 / 그냥 보유: 기간 첫날 종가 → 마지막 날 종가 (비용 없음).
   * 거래가 한 번이라도 있었던(또는 들고 있는) 종목끼리. 그런 종목이 없으면 null
   */
  compare: { stocks: number; strategyAvgPct: number; holdAvgPct: number; beatHold: number } | null;
  warnings: string[];
}

function validBars(b: Bars, vars: Set<string>) {
  for (const key of vars) {
    if (!FLOW_VARS.has(key) && !INDEX_VARS.has(key)) continue;
    const values = b[key.replace("_change", "") as keyof Bars];
    if (!values?.length || !values.every(Number.isFinite)) return false;
  }
  return b.close.every(c => Number.isFinite(c) && c > 0);
}

export async function evaluateStrategy(ctx: Ctx, scope: StrategyTarget, rule: Rule, p: Parameters, run: Execution): Promise<StrategyReport | null> {
  checkRule(rule);
  const vars = varsOf(parse(rule.buy));
  if (rule.sell) varsOf(parse(rule.sell, { allowPos: true }), vars);
  if (rule.entry === "nextOpen" || (rule.sell && rule.exit === "nextOpen")) vars.add("open");
  if (rule.stopLossPct || rule.takeProfitPct || /\batr\s*\(/.test(rule.buy + " " + rule.sell)) {
    vars.add("open").add("low").add("high");
  }
  const codes = scope.universe === "codes" ? scope.codes : undefined;
  const human = ruleText(rule);
  const { refs, bars } = await run.measure("tool", "load_universe", "검증용 일봉 불러오기", async e => {
    const loaded = await loadUniverseBars(scope.universe, codes, vars, { ctx: observed(ctx, e), historyDays: p.historyDays });
    const end = ctx.days.at(-1)!.basDd;
    const validWindows = new Map<number, boolean>();
    for (const [code, b] of loaded.bars) {
      // 모든 시계열은 같은 일봉 목록의 오른쪽 끝에 맞춰져 있다.
      const len = b.dates.length;
      if (!validWindows.has(len)) validWindows.set(len, completeDates(b.dates.map(basDd => ({ basDd })), len, end));
      if (!validWindows.get(len) || !validBars(b, vars)) loaded.bars.delete(code);
    }
    e.count = loaded.bars.size;
    if (!e.count) e.status = "empty";
    else if (e.count < (codes?.length ?? loaded.refs.length)) e.status = "partial";
    return loaded;
  });
  const returns: number[] = [];
  const entries = new Set<string>();
  const result = await run.measure("agent", "backtest", "과거 매매 검증", e => {
    const r = runBulk(refs, bars, rule, sim => {
      for (const t of sim.trades) if (t.exitDd) {
        returns.push(t.retPct);
        entries.add(t.entryDd);
      }
    });
    e.count = r.rows.length;
    e.codes = codes;
    if (!r.rows.length) e.status = "empty";
    return r;
  });
  if (!result.rows.length) return null;
  const { summary: s, from, to } = result;
  return run.measure("agent", "statistics", "종료 거래 통계 검증", e => {
    source(e, "trades");
    e.count = returns.length;
    const excluded = (codes?.length ?? refs.length) - s.stocks;
    const warnings = ["기준일에 선택한 종목의 과거 결과예요. 미래 수익이나 독립적인 시행 횟수를 뜻하지 않아요."];
    if (excluded) warnings.push("자료 부족 등으로 " + excluded + "종목을 제외했어요.");
    if (returns.length < p.minTrades) {
      e.status = returns.length ? "partial" : "empty";
      e.note = "종료 거래가 설정 기준 " + p.minTrades + "건보다 적어 해석에 주의하세요.";
      warnings.unshift(e.note);
    }
    returns.sort((a, b) => a - b);
    const n = returns.length;
    return {
      target: scope, rule, ruleText: human, from, to, stocks: s.stocks, excluded, trades: n,
      entryDates: entries.size, wins: returns.filter(r => r > 0).length,
      winRate: n ? s.winRate : null, avgReturnPct: n ? s.avgTrade : null,
      medianReturnPct: n ? Number(((returns[Math.floor((n - 1) / 2)] + returns[Math.floor(n / 2)]) / 2).toFixed(2)) : null,
      worstReturnPct: returns[0] ?? null, minTrades: p.minTrades, roundTripCostPct: COST_PCT, warnings,
      compare: s.withTrades ? { stocks: s.withTrades, strategyAvgPct: s.avgTotal, holdAvgPct: s.avgHold, beatHold: s.beatHold } : null,
    };
  });
}

