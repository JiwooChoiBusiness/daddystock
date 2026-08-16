import type { Series } from "@/lib/types";
import { ema, emaOnSeries } from "./ma";

export interface MacdResult {
  macdLine: Series;
  signalLine: Series;
  histogram: Series;
}

export function macd(values: number[], fast = 12, slow = 26, signalPeriod = 9): MacdResult {
  const emaFast = ema(values, fast);
  const emaSlow = ema(values, slow);
  const macdLine: Series = values.map((_, i) =>
    emaFast[i] != null && emaSlow[i] != null ? emaFast[i]! - emaSlow[i]! : null
  );
  const signalLine = emaOnSeries(macdLine, signalPeriod);
  const histogram: Series = values.map((_, i) =>
    macdLine[i] != null && signalLine[i] != null ? macdLine[i]! - signalLine[i]! : null
  );
  return { macdLine, signalLine, histogram };
}
