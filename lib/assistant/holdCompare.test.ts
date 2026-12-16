// 전략 검증 '그냥 들고 있었을 때' 비교 문장 (2026-12-16)
import { describe, expect, it } from "vitest";
import { holdComparisonLines, holdVerdict } from "./holdCompare";

describe("그냥 보유와 비교", () => {
  it("어느 쪽이 나았는지 %p로 결론", () => {
    expect(holdVerdict({ stocks: 10, strategyAvgPct: 3.5, holdAvgPct: 1.25, beatHold: 6 })).toBe("이 기간엔 전략대로 한 쪽이 평균 2.25%p 더 나았어요.");
    expect(holdVerdict({ stocks: 10, strategyAvgPct: -1, holdAvgPct: 4, beatHold: 2 })).toBe("이 기간엔 그냥 들고 있던 쪽이 평균 5%p 더 나았어요.");
    expect(holdVerdict({ stocks: 10, strategyAvgPct: 1.02, holdAvgPct: 1, beatHold: 5 })).toBe("이 기간엔 전략대로 한 것과 그냥 들고 있던 것이 비슷했어요.");
  });
  it("답 글 두 줄: 종목 수·비용 반영·전략이 나은 종목 비율", () => {
    const [line, verdict] = holdComparisonLines({ compare: { stocks: 893, strategyAvgPct: -2.1, holdAvgPct: 5.4, beatHold: 268 } });
    expect(line).toBe("그냥 들고 있었을 때와 비교 (같은 기간, 거래가 있었던 893종목 평균): 전략대로 -2.1% (비용 반영) · 그냥 보유 +5.4% · 전략이 더 나은 종목 268개 (30%)");
    expect(verdict).toBe("이 기간엔 그냥 들고 있던 쪽이 평균 7.5%p 더 나았어요.");
    expect(holdComparisonLines({ compare: null })).toEqual([]);
  });
});
