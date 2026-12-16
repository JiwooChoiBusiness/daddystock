// 전략 검증 '그냥 들고 있었을 때' 비교 문장 (2026-12-16)
import { describe, expect, it } from "vitest";
import { holdComparisonLines, holdVerdict, openPositionLines } from "./holdCompare";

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
  it("아직 팔지 못한 거래: 건수·평균·손실 큰 순 3건·나머지 수", () => {
    const worst = [
      { name: "삼성전자", entryDd: "20260623", entry: 347500, lastClose: 174000, retPct: -50.05, days: 123 },
    ];
    expect(openPositionLines({ open: { count: 1, avgRetPct: -50.05, longestDays: 123, worst } })).toEqual([
      "아직 팔지 못하고 들고 있는 거래 1건 - 위 승률·거래당 평균엔 빠져 있고, 아래 '전략대로'엔 마지막 종가로 들어가요.",
      "· 삼성전자: 2026.6.23 347,500원에 사서 지금 174,000원 (-50.05%, 123거래일째)",
    ]);
    const many = openPositionLines({ open: { count: 5, avgRetPct: 2.1, longestDays: 9, worst: [worst[0], worst[0], worst[0]] } });
    expect(many[0]).toContain("5건 (마지막 종가 기준 평균 +2.1%)");
    expect(many.at(-1)).toBe("· 그 밖에 2건");
    expect(openPositionLines({ open: { count: 0, avgRetPct: 0, longestDays: 0, worst: [] } })).toEqual([]);
    expect(openPositionLines({})).toEqual([]);
  });
});
