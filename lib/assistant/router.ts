import { ask, type AskOptions, type AssistantReply, type ChatTurn } from "./gemini";
import { type Routing } from "./modes";
import { loadSettings } from "./settings";
import { verifyStrategy, type StrategyReport, type StrategyTarget } from "./strategy";
import type { Execution } from "./trace";

export interface RoutedReply extends AssistantReply {
  routing: Routing;
  settingsVersion?: number;
  strategy?: StrategyReport;
}

/** 한 질문 내에서는 설정을 한 번만 읽고, 관리자 기록과 실제 계산에 같은 버전을 사용한다. */
export async function runAssistant(history: ChatTurn[], routing: Routing, run: Execution,
  opts: AskOptions, target?: StrategyTarget): Promise<RoutedReply> {
  const mode = routing.resolved;
  if (mode !== "quick") {
    run.trace.settings = await run.measure("tool", "settings", "분석 기준 불러오기", () => loadSettings());
  }
  const data = await run.measure("agent", mode, { quick: "빠른 검색", analysis: "종합 분석", strategy: "전략 검증" }[mode], async e => {
    const reply = mode === "strategy" ? await verifyStrategy(history, opts, run, target) : await ask(history, { ...opts, run });
    e.model = reply.model;
    e.count = reply.cards?.items.length;
    if (mode === "strategy" && !("strategy" in reply)) e.status = "clarify";
    if (mode === "analysis" && !reply.analysis) e.status = e.count === 0 ? "empty" : "skipped";
    if (mode === "analysis" && reply.analysis?.warnings.length) e.status = "partial";
    if (run.trace.usage?.fallback || run.trace.entries.some(s => s.name === "strategy_check" && s.status === "partial")) e.status = "partial";
    if (run.trace.entries.some(s => s.kind === "tool" && s.status === "error")) e.status = "partial";
    return reply.analysis?.strategy ? { ...reply, strategy: reply.analysis.strategy } : reply;
  });
  return { ...data, routing, settingsVersion: run.trace.settings?.version, elapsedMs: Date.now() - run.started };
}
