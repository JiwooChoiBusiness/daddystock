// 전략 검증: 같은 기간 '그냥 들고 있었을 때'와 비교 문장 (2026-12-16). 서버 답 글과 화면 카드가 같이 씀 - 의존성 없는 순수 함수
type Compare = { stocks: number; strategyAvgPct: number; holdAvgPct: number; beatHold: number } | null;

/** 전략 평균 - 그냥 보유 평균 (%p, 소수 둘째 자리) */
export const holdDiff = (c: NonNullable<Compare>) => Math.round((c.strategyAvgPct - c.holdAvgPct) * 100) / 100;

/** 한 줄 결론: 0.1%p 안쪽이면 비슷 */
export function holdVerdict(c: NonNullable<Compare>): string {
  const d = holdDiff(c);
  if (Math.abs(d) < 0.1) return "이 기간엔 전략대로 한 것과 그냥 들고 있던 것이 비슷했어요.";
  return d > 0 ? "이 기간엔 전략대로 한 쪽이 평균 " + d + "%p 더 나았어요." : "이 기간엔 그냥 들고 있던 쪽이 평균 " + Math.abs(d) + "%p 더 나았어요.";
}

/** 답 글용 두 줄. 비교할 종목이 없으면 [] */
export function holdComparisonLines(r: { compare: Compare }): string[] {
  const c = r.compare;
  if (!c) return [];
  const sign = (v: number) => (v > 0 ? "+" : "") + v + "%";
  return [
    "그냥 들고 있었을 때와 비교 (같은 기간, 거래가 있었던 " + c.stocks + "종목 평균): 전략대로 " + sign(c.strategyAvgPct) + " (비용 반영) · 그냥 보유 " + sign(c.holdAvgPct) +
      " · 전략이 더 나은 종목 " + c.beatHold + "개 (" + Math.round((c.beatHold / c.stocks) * 100) + "%)",
    holdVerdict(c),
  ];
}
