import type { Candle, MaConfig } from "@/lib/types";
import { computeMaCrossSignals } from "./cross";
import { computePairTrades, filterByPairLabel, mostFrequentPairLabel } from "./stats";

// 이격 필터 스윕: 과거 데이터에서 필터 값별 성과를 계산해
// 보수적/진보적 추천을 만든다 (근거 숫자를 전부 노출하는 설명 가능한 규칙).

export const GAP_SWEEP_VALUES = Array.from({ length: 17 }, (_, i) =>
  Number((i * 0.05).toFixed(2))
); // 0.00 ~ 0.80

/** 보수적 후보 최소 거래 수 — 표본 1~2회의 "승률 100% 착시" 방지 */
export const MIN_TRADES_CONSERVATIVE = 5;

export interface FilterCandidate {
  minGapPct: number;
  trades: number;
  wins: number;
  winRatePct: number; // trades가 0이면 0
  cumulativeReturnPct: number;
}

export interface FilterRecommendation {
  pairLabel: string;
  candidates: FilterCandidate[]; // 스윕 전체 (필터 값 오름차순)
  conservative: FilterCandidate | null;
  aggressive: FilterCandidate | null;
}

/** 보수적: 거래 MIN_TRADES_CONSERVATIVE회 이상 중 승률 최대. 동률이면 거래 수 많은 쪽 */
export function pickConservative(candidates: FilterCandidate[]): FilterCandidate | null {
  let best: FilterCandidate | null = null;
  for (const c of candidates) {
    if (c.trades < MIN_TRADES_CONSERVATIVE) continue;
    if (
      !best ||
      c.winRatePct > best.winRatePct ||
      (c.winRatePct === best.winRatePct && c.trades > best.trades)
    ) {
      best = c;
    }
  }
  return best;
}

/** 진보적: 거래 수가 최대 거래 수의 절반 이상인 후보 중 누적 수익 최대 */
export function pickAggressive(candidates: FilterCandidate[]): FilterCandidate | null {
  const maxTrades = Math.max(0, ...candidates.map((c) => c.trades));
  if (maxTrades === 0) return null;
  const threshold = maxTrades / 2;
  let best: FilterCandidate | null = null;
  for (const c of candidates) {
    if (c.trades < threshold) continue;
    if (!best || c.cumulativeReturnPct > best.cumulativeReturnPct) best = c;
  }
  return best;
}

export function optimizeGapFilter(
  symbol: string,
  candles: Candle[],
  maLines: MaConfig[],
  confirmBars: number
): FilterRecommendation | null {
  if (candles.length === 0) return null;

  // 쌍은 필터 0% 기준으로 한 번만 고정 — 스윕 내내 같은 쌍을 비교해야 공정하다
  const baseSignals = computeMaCrossSignals(symbol, candles, maLines, {
    confirmBars,
    minGapPct: 0,
  }).filter((s) => !s.pending);
  const pairLabel = mostFrequentPairLabel(baseSignals);
  if (!pairLabel) return null;

  const candidates: FilterCandidate[] = GAP_SWEEP_VALUES.map((minGapPct) => {
    const signals = computeMaCrossSignals(symbol, candles, maLines, {
      confirmBars,
      minGapPct,
    }).filter((s) => !s.pending);
    const trades = computePairTrades(candles, filterByPairLabel(signals, pairLabel));
    return {
      minGapPct,
      trades: trades.trades,
      wins: trades.wins,
      winRatePct: trades.trades > 0 ? (trades.wins / trades.trades) * 100 : 0,
      cumulativeReturnPct: trades.cumulativeReturnPct,
    };
  });

  return {
    pairLabel,
    candidates,
    conservative: pickConservative(candidates),
    aggressive: pickAggressive(candidates),
  };
}
