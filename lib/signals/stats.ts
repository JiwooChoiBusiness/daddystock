import type { Candle, Signal } from "@/lib/types";

// "골든크로스 매수 → 같은 쌍 데드크로스 매도" 전략의 과거 성과 집계.
export interface StrategyStats {
  pairLabel: string; // "5×20"
  trades: number; // 완결된 매수→매도 사이클 수
  wins: number;
  avgReturnPct: number; // 완결 거래 평균 수익률 (%)
  cumulativeReturnPct: number; // 모든 완결 거래를 복리로 반복했을 때 누적 수익률 (%)
  /** 마지막 골든크로스 이후 아직 데드크로스가 없는 진행 중 구간 */
  open?: { entryPrice: number; returnPct: number };
}

/** 한 쌍의 시간순 신호 목록 → 거래 성과 (GC 진입 → 같은 쌍 DC 청산 반복) */
export function computePairTrades(
  candles: Candle[],
  signalsOfPair: Signal[]
): Pick<StrategyStats, "trades" | "wins" | "avgReturnPct" | "cumulativeReturnPct" | "open"> {
  const returns: number[] = [];
  let entryPrice: number | null = null;
  for (const s of signalsOfPair) {
    if (s.direction === "golden") {
      if (entryPrice == null) entryPrice = s.price; // 연속 골든은 첫 진입 유지
    } else if (entryPrice != null) {
      if (entryPrice > 0) returns.push(s.price / entryPrice - 1);
      entryPrice = null;
    }
  }

  const lastClose = candles.length > 0 ? candles[candles.length - 1].close : 0;
  const open =
    entryPrice != null && entryPrice > 0 && lastClose > 0
      ? { entryPrice, returnPct: (lastClose / entryPrice - 1) * 100 }
      : undefined;

  const wins = returns.filter((r) => r > 0).length;
  const avgReturnPct =
    returns.length > 0 ? (returns.reduce((a, b) => a + b, 0) / returns.length) * 100 : 0;
  const cumulativeReturnPct = (returns.reduce((acc, r) => acc * (1 + r), 1) - 1) * 100;

  return { trades: returns.length, wins, avgReturnPct, cumulativeReturnPct, open };
}

/** 신호가 가장 많은 쌍 선택 (여러 쌍 혼합은 해석이 어려움) */
export function mostFrequentPairLabel(signals: Signal[]): string | null {
  const counts = new Map<string, number>();
  for (const s of signals) {
    const key = `${s.pair.fastLabel}×${s.pair.slowLabel}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [label, count] of counts) {
    if (count > bestCount) {
      best = label;
      bestCount = count;
    }
  }
  return best;
}

export function filterByPairLabel(signals: Signal[], pairLabel: string): Signal[] {
  return signals
    .filter((s) => `${s.pair.fastLabel}×${s.pair.slowLabel}` === pairLabel)
    .sort((a, b) => a.barIndex - b.barIndex);
}

export function computeCrossStats(candles: Candle[], signals: Signal[]): StrategyStats | null {
  const confirmed = signals.filter((s) => !s.pending);
  if (confirmed.length === 0 || candles.length === 0) return null;
  const pairLabel = mostFrequentPairLabel(confirmed);
  if (!pairLabel) return null;
  const trades = computePairTrades(candles, filterByPairLabel(confirmed, pairLabel));
  return { pairLabel, ...trades };
}
