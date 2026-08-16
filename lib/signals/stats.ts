import type { Candle, Signal } from "@/lib/types";

// "골든크로스 매수 → 같은 쌍 데드크로스 매도" 전략의 과거 성과 집계.
// 신호가 가장 많은 쌍 하나를 대상으로 계산 (여러 쌍 혼합은 해석이 어려움).
export interface StrategyStats {
  pairLabel: string; // "5×20"
  trades: number; // 완결된 매수→매도 사이클 수
  wins: number;
  avgReturnPct: number; // 완결 거래 평균 수익률 (%)
  /** 마지막 골든크로스 이후 아직 데드크로스가 없는 진행 중 구간 */
  open?: { entryPrice: number; returnPct: number };
}

export function computeCrossStats(candles: Candle[], signals: Signal[]): StrategyStats | null {
  const confirmed = signals.filter((s) => !s.pending);
  if (confirmed.length === 0 || candles.length === 0) return null;

  const byPair = new Map<string, Signal[]>();
  for (const s of confirmed) {
    const key = `${s.pair.fastLabel}×${s.pair.slowLabel}`;
    const list = byPair.get(key);
    if (list) list.push(s);
    else byPair.set(key, [s]);
  }
  let best: [string, Signal[]] | null = null;
  for (const entry of byPair) {
    if (!best || entry[1].length > best[1].length) best = entry;
  }
  if (!best) return null;

  const [pairLabel, list] = best;
  list.sort((a, b) => a.barIndex - b.barIndex);

  const returns: number[] = [];
  let entryPrice: number | null = null;
  for (const s of list) {
    if (s.direction === "golden") {
      if (entryPrice == null) entryPrice = s.price; // 연속 골든은 첫 진입 유지
    } else if (entryPrice != null) {
      if (entryPrice > 0) returns.push(s.price / entryPrice - 1);
      entryPrice = null;
    }
  }

  const lastClose = candles[candles.length - 1].close;
  const open =
    entryPrice != null && entryPrice > 0
      ? { entryPrice, returnPct: (lastClose / entryPrice - 1) * 100 }
      : undefined;

  const wins = returns.filter((r) => r > 0).length;
  const avgReturnPct =
    returns.length > 0 ? (returns.reduce((a, b) => a + b, 0) / returns.length) * 100 : 0;

  return { pairLabel, trades: returns.length, wins, avgReturnPct, open };
}
