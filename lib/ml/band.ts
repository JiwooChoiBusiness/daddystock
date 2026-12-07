// 최근 20거래일 일간 수익률 표준편차 (ML 카드의 "오르면·내리면 보통 몇 %" 계산용)
import type { Candle } from "@/lib/types";

export function sigma20(candles: Candle[]): number | null {
  if (candles.length < 21) return null;
  const c = candles.slice(-21).map((x) => x.close);
  const r = c.slice(1).map((v, i) => v / c[i] - 1);
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
}
