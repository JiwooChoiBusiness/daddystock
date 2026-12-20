import type { Series } from "@/lib/types";
import { sma } from "./ma";

export interface BollingerResult {
  upper: Series;
  middle: Series;
  lower: Series;
}

/**
 * 볼린저밴드 (표준편차 방식): 가운데 = period일 단순평균, 위·아래 = 평균 ± k × 표준편차(그 period일, 모집단).
 * 종목 차트는 두 개를 그림: 3일·시가·3배 + 20일·종가·2배 (2026-12-20 아버지 HTS 설정)
 */
export function bollinger(values: number[], period = 3, k = 3): BollingerResult {
  const middle = sma(values, period);
  const upper: Series = new Array(values.length).fill(null);
  const lower: Series = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    const m = middle[i];
    if (m == null) continue;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (values[j] - m) ** 2;
    const sd = Math.sqrt(sq / period);
    upper[i] = m + k * sd;
    lower[i] = m - k * sd;
  }
  return { upper, middle, lower };
}
