export {
  detectCrosses,
  deriveCrossPairs,
  computeMaCrossSignals,
  detectOptionsFrom,
  maLabel,
  type DetectOptions,
} from "./cross";
export { summarizeTrend, type TrendSummary, type Alignment } from "./summary";
export { computeCrossStats, type StrategyStats } from "./stats";
export {
  optimizeGapFilter,
  GAP_SWEEP_VALUES,
  type FilterCandidate,
  type FilterRecommendation,
} from "./optimize";
export { unitForInterval, maLineName, crossPhrase, crossPhraseShort, describePairLabel } from "./labels";
