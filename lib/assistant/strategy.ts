import { strategyTurn, ruleText } from "@/lib/lab/ai";
import { UNIVERSE_LABEL } from "@/lib/lab/data";
import { checkRule, COST_PCT, type Rule } from "@/lib/lab/sim";
import { evaluateStrategy, type StrategyTarget, type StrategyReport } from "./backtest";
import { holdComparisonLines, openPositionLines } from "./holdCompare";
export type { StrategyTarget, StrategyReport } from "./backtest";
import { reportConfigured } from "@/lib/report/llm";
import { koreanThought, type AskOptions, type AssistantReply, type ChatTurn, type Step } from "./gemini";
import { reference } from "./methods";
import { source, type Execution } from "./trace";
import { loadCtx } from "./tools";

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
    "\n위 연속 일수 정의를 앞의 예시보다 우선해. 사용자가 종목을 명시하면 stock에 정확한 종목명 하나를 넣어. 매매 조건을 빠뜨리거나 임의로 추가하지 마. 지금 전략 그대로 검증하거나 대상만 변경하면 change=false로 두고, 조건이 모호하면 되물어." +
    // "왜 9승인데 -22.86%야?"에 근거 없이 "내릴 때 크게 내려서"라고 지어냄 (2026-12-16) → 직전 결과의 숫자로만
    "\n사용자가 직전 결과의 이유를 물으면(왜·어째서·어떻게 그렇게 나왔어 등) 매매 조건은 바꾸지 말고(change=false) [지난 결과]에 적힌 숫자만으로 reply에 답해." +
    " 아직 팔지 못하고 들고 있는 거래는 승률·거래당 평균에선 빠지고 '전략대로' 누적에는 마지막 종가로 들어가. [지난 결과]에 없는 원인(진 거래가 컸다 등)은 지어내지 말고, 알 수 없으면 알 수 없다고 말해.";
  // 직전 답이 전략 검증 결과면 그 글을 [지난 결과]로 (통계·아직 팔지 못한 거래·그냥 보유 비교가 들어 있음)
  const prev = history.at(-2);
  const lastResult = prev?.role === "assistant" && prev.lastQuery?.startsWith(prefix) && prev.text ? prev.text.slice(0, 2000) : null;
  // 결과 숫자의 이유를 묻는데 직전 결과가 없으면 AI에 묻지 않음 - 자료 없이도 "졌을 때 손실이 커서"라고 지어냄 (2026-12-16 실제 확인)
  if (!lastResult && /왜|어째서|이유/.test(q) && /승|수익|손실|마이너스|플러스|이겼|졌|결과|성적|%/.test(q)) {
    return reply("바로 앞에 이 대화의 검증 결과가 없어서 이유를 설명할 수 없어요. 전략을 다시 검증한 뒤 물어봐 주세요.", history.at(-2)?.lastQuery);
  }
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
        const step: Step = { type: "thought", source: "model", text };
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
    }, q, lastResult, AbortSignal.timeout(40_000), last.rule, meta, instructions, { onThought, idleMs: 15_000, thinkingLow: false });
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
  const human = ruleText(rule);
  progress("매매 조건 해석", human);
  calls.push({ name: "strategy_test", args: { target, rule, historyDays: p.historyDays } });
  const strategy = await evaluateStrategy(ctx, target, rule, p, run);
  if (!strategy) return reply(human + "\n\n검증에 필요한 연속 일봉이나 수급·지수 자료가 부족해요. 대상과 기간을 확인해 주세요.", lastQuery);
  const { from, to, stocks, trades, entryDates, winRate, avgReturnPct } = strategy;
  progress("전략 검증", stocks + "종목 · 종료 거래 " + trades + "건");
  const text = [
    label(target) + " · " + from + " ~ " + to + " · " + stocks + "종목", human,
    "왕복 비용 " + COST_PCT + "% 반영 · 보유 중 거래 제외",
    trades ? "종료 " + trades + "건 · 진입일 " + entryDates + "개 · 승률 " + winRate + "%\n거래당 평균 " + avgReturnPct + "% · 중앙값 " + strategy.medianReturnPct + "% · 최저 " + strategy.worstReturnPct + "%" : "종료된 거래가 없어 승률과 수익률을 표시할 수 없어요.",
    ...openPositionLines(strategy), // 아직 들고 있는 거래 (승률엔 빠지고 '전략대로'엔 들어감)
    ...holdComparisonLines(strategy), // 그래서 그냥 들고 있는 것보다 나았나 (2026-12-16)
    ...strategy.warnings,
  ].join("\n");
  return { ...reply(text, lastQuery), strategy, basDd: to };
}
