import type { Series } from "@/lib/types";

// 모든 지표 공통 규약: 입력과 같은 길이의 배열을 반환하고
// 계산 불가능한 워밍업 구간은 null. candles[i] ↔ series[i]가 항상 같은 봉.

export function sma(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period < 1 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

// 시드 = 첫 period개의 SMA (첫 값 시드는 데이터 시작점에 민감해서 사용하지 않음)
export function ema(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period < 1 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = prev + k * (values[i] - prev);
    out[i] = prev;
  }
  return out;
}

/** null 워밍업 구간을 건너뛰고 첫 유효값부터 EMA (MACD 시그널용) */
export function emaOnSeries(series: Series, period: number): Series {
  const out: Series = new Array(series.length).fill(null);
  const start = series.findIndex((v) => v != null);
  if (start < 0 || series.length - start < period) return out;
  let sum = 0;
  for (let i = start; i < start + period; i++) sum += series[i]!;
  let prev = sum / period;
  out[start + period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = start + period; i < series.length; i++) {
    prev = prev + k * (series[i]! - prev);
    out[i] = prev;
  }
  return out;
}
