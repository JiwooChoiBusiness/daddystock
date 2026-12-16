import type { Parameters } from "./methods";
import type { Card } from "./tools";
import type { MlEvidence } from "./mlAnalysis";
import type { StrategyReport } from "./backtest";
import { holdComparisonLines, openPositionLines } from "./holdCompare";
import type { Agent } from "./planner";
import type { trend, risk, net, breadth } from "./indicators";
export { completeDates } from "./dates";
export { analyze } from "./orchestrator";

type Item = Pick<Card, "code" | "name"> & {
  trend: ReturnType<typeof trend>;
  risk: ReturnType<typeof risk>;
  flow: ReturnType<typeof net>;
  ml?: MlEvidence;
};
export interface Analysis {
  basDd: string;
  windows: Pick<Parameters, "trendDays" | "riskDays" | "flowDays">;
  market: ReturnType<typeof breadth>;
  candidates: number;
  items: Item[];
  warnings: string[];
  agents?: Agent[];
  checks?: string[];
  strategy?: StrategyReport;
}

// 이미지 판독은 대화 모델을 호출하지 않으므로 계산 결과를 직접 표시한다.
export function analysisText(r: Analysis) {
  const w = r.windows;
  return [
    "종합 분석 · 검색 결과 " + r.candidates + "개 중 " + r.items.length + "개",
    ...r.items.map(x => [
      x.name,
      x.trend && w.trendDays + "일 수익률 " + x.trend.returnPct + "%",
      x.flow && w.flowDays + "일 순매수 외국인 " + x.flow.foreignEok + "억 / 기관 " + x.flow.institutionEok + "억",
      x.risk && w.riskDays + "일 최대 낙폭 " + x.risk.maxDrawdownPct + "%",
      x.ml && "공개 " + x.ml.model + " " + x.ml.grade, x.ml?.reason, x.ml?.review,
    ].filter(Boolean).join(" · ")),
    ...r.market.map(m => m.market + " 상승 종목 " + m.up + "/" + m.total),
    ...(r.checks ?? []),
    ...(r.strategy ? [r.strategy.ruleText, "종료 거래 " + r.strategy.trades + "건", ...openPositionLines(r.strategy), ...holdComparisonLines(r.strategy), ...r.strategy.warnings] : []),
    ...r.warnings,
  ].join("\n");
}
