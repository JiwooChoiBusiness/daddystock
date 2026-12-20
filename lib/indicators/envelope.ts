import { sma } from "./ma";
import type { BollingerResult } from "./bollinger";

/**
 * 엔벨로프: 가운데 = period일 단순평균, 위·아래 = 평균 × (1 ± pct/100). 폭이 늘 일정해 평균선을 따라 부드럽게 움직인다.
 * 종목 차트 '볼린저' 실선 = 3일 시가 평균 ±3% (2026-12-20 아버지 요청 — 3일 표준편차 밴드는 폭이 4~57%로 출렁여 보기 싫다고 하심)
 */
export function envelope(values: number[], period = 3, pct = 3): BollingerResult {
  const middle = sma(values, period);
  const f = pct / 100;
  return {
    upper: middle.map((m) => (m == null ? null : m * (1 + f))),
    middle,
    lower: middle.map((m) => (m == null ? null : m * (1 - f))),
  };
}
