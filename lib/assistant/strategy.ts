import { strategyTurn, ruleText } from "@/lib/lab/ai";
import { runBulk } from "@/lib/lab/bulk";
import { loadUniverseBars, UNIVERSE_LABEL, type Universe } from "@/lib/lab/data";
import { FLOW_VARS, INDEX_VARS, parse, varsOf, type Bars } from "@/lib/lab/formula";
import { checkRule, COST_PCT, type Rule } from "@/lib/lab/sim";
import { reportConfigured } from "@/lib/report/llm";
import { koreanThought, type AskOptions, type AssistantReply, type ChatTurn, type Step } from "./gemini";
import { reference } from "./methods";
import { observed, source, type Execution } from "./trace";
import { loadCtx } from "./tools";
import { completeDates } from "./analysis";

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
  warnings: string[];
}

export function isTarget(raw: unknown): raw is StrategyTarget {
  if (!raw || typeof raw !== "object") return false;
  const { universe, codes } = raw as Record<string, unknown>;
  if (universe === "codes") return Object.keys(raw).length === 2 && Array.isArray(codes) && codes.length > 0 && codes.length <= 100 &&
    codes.every(c => typeof c === "string" && /^[0-9A-Z]{6}$/.test(c)) && new Set(codes).size === codes.length;
  return Object.keys(raw).length === 1 && typeof universe === "string" && Object.hasOwn(UNIVERSE_LABEL, universe);
}

const prefix = "strategy_test ";
function prior(query?: string): { target?: StrategyTarget; rule?: Rule } {
  if (!query?.startsWith(prefix)) return {};
  try {
    const { target, rule } = JSON.parse(query.slice(prefix.length));
    const saved = isTarget(target) ? target : undefined;
    if (!rule || typeof rule.buy !== "string" || (rule.sell !== null && typeof rule.sell !== "string") ||
        ![rule.entry, rule.exit].every(x => ["close", "nextOpen"].includes(x)) ||
        ![rule.stopLossPct, rule.takeProfitPct, rule.maxHoldDays].every(x => x === null || (Number.isFinite(x) && x > 0))) {
      return { target: saved };
    }
    checkRule(rule);
    return { target: saved, rule };
  } catch {
    return {};
  }
}

function marketTarget(q: string): StrategyTarget | undefined {
  if (/제외|빼고|말고/.test(q)) return;
  const top = q.match(/거래대금\s*상위\s*(100|300)(?!\d)/);
  if (top) return { universe: top[1] === "100" ? "top100" : "top300" };
  if (/전\s*종목|전체\s*시장/.test(q)) return { universe: "all" };
  if (/코스피\s*(전체|종목|시장)/.test(q)) return { universe: "KOSPI" };
  if (/코스닥\s*(전체|종목|시장)/.test(q)) return { universe: "KOSDAQ" };
  // 대상만 짧게 답한 경우 ('코스피', '코스닥으로', '코스피로 해줘') — 종목 이름으로 보고 못 찾던 것 (2026-12-15)
  const m = /^(코스피|코스닥)(?:전체|시장|종목)?(?:으로|로|만|에서|에)?(?:해줘|해주세요|해|검증해줘|검증)?$/.exec(q.replace(/\s+/g, "").replace(/[.!?~]+$/, ""));
  if (m) return { universe: m[1] === "코스피" ? "KOSPI" : "KOSDAQ" };
}

function validBars(b: Bars, vars: Set<string>) {
  for (const key of vars) {
    if (!FLOW_VARS.has(key) && !INDEX_VARS.has(key)) continue;
    const values = b[key.replace("_change", "") as keyof Bars];
    if (!values?.length || !values.every(Number.isFinite)) return false;
  }
  return b.close.every(c => Number.isFinite(c) && c > 0);
}

export async function verifyStrategy(history: ChatTurn[], opts: AskOptions, run: Execution, selected?: StrategyTarget): Promise<AssistantReply & { strategy?: StrategyReport }> {
  const p = run.trace.settings!.values;
  const q = history.at(-1)!.text;
  const last = prior(history.at(-2)?.lastQuery);
  const steps: Step[] = [], calls: NonNullable<AssistantReply["calls"]> = [];
  const meta = { models: [] as string[], thinking: [] as string[] };
  const progress = (title: string, result: string) => {
    const step: Step = { type: "tool", title, detail: "", result };
    steps.push(step);
    opts.onStep?.(step);
  };
  const reply = (text: string, lastQuery?: string): AssistantReply => ({
    text, lastQuery, steps, calls, elapsedMs: Date.now() - run.started, tokens: 0, model: meta.models.at(-1) ?? "전략 검증",
  });
  if (opts.image || opts.phone) return reply("전략 검증은 글로 적은 매매 규칙을 사용해요. 사진으로 찾으려면 빠른 검색이나 종합 분석을 선택해 주세요.");
  if (!reportConfigured()) return reply("실험실 AI가 설정되지 않아 전략을 검증할 수 없어요.");

  const contextCode = opts.context?.stock?.code;
  let target = selected ?? marketTarget(q) ?? last.target ?? (contextCode ? { universe: "codes" as const, codes: [contextCode] } : undefined);
  const ctx = await loadCtx();
  const rows = ctx.days.at(-1)?.rows ?? [];
  if (!rows.length) return reply("전략을 검증할 기준일 시세가 없어요.");
  const label = (t: StrategyTarget) => t.universe !== "codes" ? UNIVERSE_LABEL[t.universe] :
    t.codes.length === 1 ? rows.find(r => r.code === t.codes[0])?.name ?? t.codes[0] : "선택한 " + t.codes.length + "종목";
  const instructions = "\n[데이터 비서 전략 검증]\n" + reference("strategy", p) +
    "\n위 연속 일수 정의를 앞의 예시보다 우선해. 사용자가 종목을 명시하면 stock에 정확한 종목명 하나를 넣어. 매매 조건을 빠뜨리거나 임의로 추가하지 마. 지금 전략 그대로 검증하거나 대상만 변경하면 change=false로 두고, 조건이 모호하면 되물어.";
  // AI 생각 요약: 다른 모드처럼 한국어로 '생각 과정'에 (번역은 질문당 3단락까지, 순서대로)
  let translated = 0, received = 0, shown = 0;
  let thoughts: Promise<void> = Promise.resolve();
  const onThought = (section: string) => {
    received++;
    if (translated++ >= 3) return;
    const ko = koreanThought(section);
    thoughts = thoughts
      .then(async () => {
        const text = await ko;
        if (!text) return;
        shown++;
        const step: Step = { type: "thought", text };
        steps.push(step);
        opts.onStep?.(step);
      })
      .catch(() => {});
  };
  const turn = await run.measure("agent", "strategy_rules", "매매 조건 해석", async e => {
    source(e, "prices", ctx.days.slice(-1));
    const out = await strategyTurn({
      name: target ? label(target) : "미지정", versions: [],
      chat: history.slice(0, -1).map(t => ({ role: t.role === "user" ? "user" : "ai", text: t.text, at: 0 })),
    // 응답이 15초 멈추면 다음 모델 (기본 30초면 첫 모델이 멈출 때 40초 안에 다음 모델이 못 끝내 '답을 가져오지 못했어요', 2026-12-15)
    // 생각 강도(low)로는 이 변환에서 생각을 거의 안 해 요약이 안 옴 (점검 4번 모두 0) → 강도는 모델 기본값
    }, q, null, AbortSignal.timeout(40_000), last.rule, meta, instructions, { onThought, idleMs: 15_000, thinkingLow: false });
    await thoughts;
    e.model = meta.models.at(-1);
    e.note = `생각 요약 ${received}단락 · 표시 ${shown}${meta.thinking.length ? ` · ${meta.thinking.join(" / ")}` : ""}`.slice(0, 300); // 관리자 기록: 요약이 안 왔는지, 번역이 안 됐는지 구분
    if (!out.rule && !last.rule) e.status = "clarify";
    return out;
  });
  if (!selected && turn.stock && !marketTarget(q)) { // 시장을 말했는데 AI가 '코스피'를 종목 칸에 넣은 경우는 시장으로
    const query = turn.stock.replace(/\s/g, "").toUpperCase();
    const hits = rows.filter(r => r.code === query || r.name.replace(/\s/g, "").toUpperCase() === query);
    if (hits.length !== 1) return reply("검증할 종목을 확인하지 못했어요. 종목명이나 6자리 코드를 알려 주세요.", prefix + JSON.stringify({ rule: turn.rule ?? last.rule, pending: "target" }));
    target = { universe: "codes", codes: [hits[0].code] };
  }
  const rule = turn.rule ?? last.rule;
  const lastQuery = prefix + JSON.stringify({ target, rule, pending: !rule ? "rule" : !target ? "target" : undefined });
  if (!rule || (!turn.rule && !turn.stock && !marketTarget(q) && !/그대로|다시\s*검증/.test(q) && !(selected && !last.target))) {
    return reply([turn.reply, ...(turn.options ?? [])].join("\n"), lastQuery);
  }
  if (!target) return reply("어떤 종목에 적용할까요? 종목명이나 코스피 전체, 코스닥 전체처럼 대상을 알려 주세요.", lastQuery);
  checkRule(rule);
  const vars = varsOf(parse(rule.buy));
  if (rule.sell) varsOf(parse(rule.sell, { allowPos: true }), vars);
  if (rule.entry === "nextOpen" || (rule.sell && rule.exit === "nextOpen")) vars.add("open");
  if (rule.stopLossPct || rule.takeProfitPct || /\batr\s*\(/.test(rule.buy + " " + rule.sell)) {
    vars.add("open").add("low").add("high");
  }
  const scope = target;
  const codes = scope.universe === "codes" ? scope.codes : undefined;
  const human = ruleText(rule);
  progress("매매 조건 해석", human);
  calls.push({ name: "strategy_test", args: { target, rule, historyDays: p.historyDays } });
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
  if (!result.rows.length) return reply(human + "\n\n검증에 필요한 연속 일봉이나 수급·지수 자료가 부족해요. 대상과 기간을 확인해 주세요.", lastQuery);
  const { summary: s, from, to } = result;
  const strategy = await run.measure("agent", "statistics", "종료 거래 통계 검증", e => {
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
    };
  });
  progress("전략 검증", s.stocks + "종목 · 종료 거래 " + s.trades + "건");
  const text = [
    label(scope) + " · " + from + " ~ " + to + " · " + s.stocks + "종목", human,
    "왕복 비용 " + COST_PCT + "% 반영 · 보유 중 거래 제외",
    s.trades ? "종료 " + s.trades + "건 · 진입일 " + entries.size + "개 · 승률 " + s.winRate + "%\n거래당 평균 " + s.avgTrade + "% · 중앙값 " + strategy.medianReturnPct + "% · 최저 " + strategy.worstReturnPct + "%" : "종료된 거래가 없어 승률과 수익률을 표시할 수 없어요.",
    ...strategy.warnings,
  ].join("\n");
  return { ...reply(text, lastQuery), strategy, basDd: to };
}
