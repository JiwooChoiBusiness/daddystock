import type { Candle, Series } from "@/lib/types";

export interface ObvResult {
  /** OBV의 period일 단순평균 (차트 기본 14) */
  line: Series;
  /** 위 선의 signal일 단순평균 (기본 9) */
  signal: Series;
}

/** OBV 원값: 종가가 전날보다 오르면 거래량을 더하고, 내리면 빼고, 같으면 그대로 (첫 봉 0) */
export function obv(candles: Pick<Candle, "close" | "volume">[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (i === 0) {
      out.push(0);
      continue;
    }
    const d = candles[i].close - candles[i - 1].close;
    out.push(out[i - 1] + (d > 0 ? candles[i].volume : d < 0 ? -candles[i].volume : 0));
  }
  return out;
}

/** null 워밍업을 건너뛰고 첫 유효값부터 단순평균 */
function smaOnSeries(series: Series, period: number): Series {
  const out: Series = new Array(series.length).fill(null);
  const start = series.findIndex((v) => v != null);
  if (start < 0 || period < 1) return out;
  let sum = 0;
  for (let i = start; i < series.length; i++) {
    sum += series[i]!;
    if (i - start >= period) sum -= series[i - period]!;
    if (i - start >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** 차트 OBV 칸: OBV 14일 평균 + 그 선의 9일 시그널 (2026-12-18 아버지 요청 — MACD처럼 두 선이 엇갈리는 걸 봄) */
export function obvLines(candles: Pick<Candle, "close" | "volume">[], period = 14, signalPeriod = 9): ObvResult {
  const raw = obv(candles);
  const line: Series = new Array(raw.length).fill(null);
  let sum = 0;
  for (let i = 0; i < raw.length; i++) {
    sum += raw[i];
    if (i >= period) sum -= raw[i - period];
    if (i >= period - 1) line[i] = sum / period;
  }
  return { line, signal: smaOnSeries(line, signalPeriod) };
}
