import type { Candle, MaConfig, Signal } from "@/lib/types";
import { ema, sma } from "@/lib/indicators";
import { maLabel } from "./cross";

export type Alignment = "bullish" | "bearish" | "mixed";

export interface TrendSummary {
  alignment: Alignment;
  /** "주가 > 5 > 20 > 60" 형태 (현재 값 순서) */
  orderText: string;
  /** 가장 최근 확정 신호 */
  lastSignal: Signal | null;
  barsSince: number | null;
  /** 기준 MA 이격도 최신값 (%) */
  disparity: number | null;
  disparityBase: number;
}

export function summarizeTrend(
  candles: Candle[],
  maLines: MaConfig[],
  signals: Signal[],
  disparityBase: number
): TrendSummary {
  const lastIdx = candles.length - 1;
  const closes = candles.map((c) => c.close);
  const visible = maLines.filter((l) => l.visible).sort((a, b) => a.period - b.period);

  const chain: { label: string; value: number }[] = [{ label: "주가", value: closes[lastIdx] }];
  for (const l of visible) {
    const v = (l.type === "EMA" ? ema(closes, l.period) : sma(closes, l.period))[lastIdx];
    if (v != null) chain.push({ label: maLabel(l), value: v });
  }

  let alignment: Alignment = "mixed";
  if (chain.length >= 3) {
    const desc = chain.every((c, i) => i === 0 || chain[i - 1].value > c.value);
    const asc = chain.every((c, i) => i === 0 || chain[i - 1].value < c.value);
    alignment = desc ? "bullish" : asc ? "bearish" : "mixed";
  }

  const confirmed = signals.filter((s) => !s.pending);
  const lastSignal = confirmed.length > 0 ? confirmed[confirmed.length - 1] : null;

  const baseMa = sma(closes, disparityBase)[lastIdx];
  const disparity = baseMa != null && baseMa !== 0 ? (closes[lastIdx] / baseMa) * 100 : null;

  return {
    alignment,
    // 실제 현재 값 내림차순으로 표기 (역배열이면 "60 > 20 > 5 > 주가")
    orderText: [...chain]
      .sort((a, b) => b.value - a.value)
      .map((c) => c.label)
      .join(" > "),
    lastSignal,
    barsSince: lastSignal ? lastIdx - lastSignal.barIndex : null,
    disparity,
    disparityBase,
  };
}
