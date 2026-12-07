import { describe, expect, it } from "vitest";
import { explain, factSentence, recentLine, themeSums, THEMES } from "./explain";

const sums = (o: Partial<Record<(typeof THEMES)[number], number>>) => THEMES.map((t) => o[t] ?? 0);

describe("ML 설명 문장", () => {
  it("상위: 점수를 가장 크게 올린 주제 두 개를 실제 수치로", () => {
    const e = explain(1, sums({ trend: 0.08, volume: 0.05, foreign: 0.01, heat: -0.06 }), { ret_20: -0.182, value_ratio: Math.log(2.1), frg_streak: 3 }, 0.58);
    expect(e.headline).toBe("좋은 편이에요");
    expect(e.reason).toBe("최근 한 달 동안 18% 빠졌는데, 많이 빠진 만큼 되돌림이 나올 수 있다고 봤어요. 오늘 거래가 평소의 2.1배로 붙었는데, 관심이 몰린 걸 좋게 봤어요.");
    expect(e.odds).toContain("100번 중 58번");
  });
  it("주의: 점수를 내린 주제", () => {
    const e = explain(-1, sums({ heat: -0.07, inst: -0.04, trend: 0.02 }), { rsi14: 78.4, inst_streak: -5 }, 0.38);
    expect(e.reason).toBe("단기 과열 신호(RSI 78)가 부담이라고 봤어요. 기관이 5일째 팔고 있는 점을 안 좋게 봤어요.");
    expect(e.odds).toContain("100번 중 38번만");
  });
  it("보통: 좋은 점과 걸리는 점", () => {
    const e = explain(0, sums({ foreign: 0.03, short: -0.02 }), { frg_streak: 2, ret_5: -0.034 }, 0.5);
    expect(e.reason).toBe("좋게 본 점과 걸리는 점이 섞여 있어요. 외국인이 2일째 사고 있는 점을 좋게 봤어요. 반면 최근 5일 동안 3.4% 빠졌고, 힘이 약하다고 봤어요.");
  });
  it("대형주 + 차분함은 한 문장, 판단이 안 담긴 사실은 이유로 안 씀", () => {
    const e = explain(1, sums({ size: 0.05, volatility: 0.04, inst: 0.03, trend: 0.02 }), { log_mktcap_rk: 0.9, vol20_rk: 0.2, vol20: 0.028, inst_streak: -2, ret_20: -0.06 }, null);
    expect(e.reason).toBe("대형주이고 하루 ±2.8% 정도로 차분하게 움직여서 안정적인 편이라고 봤어요. 최근 한 달 동안 6.0% 빠졌는데, 많이 빠진 만큼 되돌림이 나올 수 있다고 봤어요.");
  });
  it("거래량 배수가 터무니없으면 '10배 넘게'", () => {
    expect(factSentence("volume", { value_ratio: 30 }, -1)).toBe("오늘 거래가 평소의 10배 넘게 붙었는데, 갑자기 몰린 거래라 조심스럽게 봤어요");
  });
  it("수치·기여가 없으면 이유 없이", () => {
    expect(explain(1, undefined, undefined, null)).toEqual({ headline: "좋은 편이에요", reason: null, odds: null });
    expect(factSentence("heat", {})).toBeNull();
  });
  it("주제 합", () => {
    expect(themeSums(["ret_20", "rsi14", "x"], [0.1, -0.2, 9])).toEqual(sums({ trend: 0.1, heat: -0.2 }));
  });
  it("최근 성적 한 줄 (틀릴 때도 그대로)", () => {
    const r = { from: "20261123", to: "20261130", days: 6, top: -0.0504, bottom: 0.0044 };
    expect(recentLine(1, r)).toBe("최근 11/23~11/30에 ML이 좋게 본 종목들은 5일 뒤 평균보다 −5.0%였어요. 요즘은 잘 안 맞고 있어요.");
    expect(recentLine(-1, r)).toBe("최근 11/23~11/30에 ML이 조심하라고 한 종목들은 5일 뒤 평균보다 +0.4%였어요. 요즘은 잘 안 맞고 있어요.");
    expect(recentLine(0, { ...r, top: 0.012, bottom: -0.03 })).toBe("최근 11/23~11/30에 ML 상위 종목은 5일 뒤 평균보다 +1.2%, 주의 종목은 −3.0%였어요.");
    expect(recentLine(1, { ...r, days: 2 })).toBeNull();
  });
});
