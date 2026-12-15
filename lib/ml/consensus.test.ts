import { describe, expect, it } from "vitest";
import { decide, type Signals } from "./consensus";
import { CHECK_GROUPS, crossDay, memberships, PAIRS, summarizeCross } from "./crossCheck";

const pick = (change: Partial<Signals> = {}) => decide({
  code: "A", g: 0, rank2: 50, rank3: 50, rank4: 50, risk4: 50, ...change,
}, 100, true);

describe("같은 날 네 모델의 판단 조율", () => {
  it("네 모델의 가능한 방향 조합을 모두 점검한다", () => {
    for (const g of [-1, 0, 1] as const) for (const rank2 of [1, 50, 100])
      for (const rank3 of [1, 50, 100]) for (const rank4 of [1, 50]) for (const risk4 of [1, 50]) {
        const d = pick({ g, rank2, rank3, rank4, risk4 });
        const keys = memberships(d);
        expect(CHECK_GROUPS.filter(k => keys.includes(k))).toEqual([d.group]);
        if (rank4 === 1 && risk4 === 1) expect(d.group).toBe("both");
        else if (d.upper.length && d.lower.length) expect(d.group).toBe("conflict");
        else if (d.upper.length >= 2) expect(d.group).toBe("upper");
        else if (d.lower.length >= 2) expect(d.group).toBe("lower");
        expect(keys.filter(k => ["supported", "rest", "flagged"].includes(k))).toHaveLength(rank3 === 1 ? 1 : 0);
        for (const [i, pair] of PAIRS.entries()) {
          const checks = keys.filter(k => k.startsWith(i + "-"));
          if (d.both && pair[1] === "ML4") expect(checks).toHaveLength(0);
          expect(checks.length).toBeLessThanOrEqual(1);
        }
      }
  });
  it("경계와 보통을 구분하고 ML4 양쪽 신호로 합의를 만들지 않는다", () => {
    expect(pick({ rank3: 10, rank2: 11 }).group).toBe("singleUpper");
    expect(pick({ rank2: 91, rank3: 90 }).group).toBe("singleLower");
    expect(pick({ g: 1, rank3: 1, risk4: 1 }).group).toBe("conflict");
    expect(pick({ rank3: 1, rank2: 1, rank4: 1, risk4: 1 }).group).toBe("both");
    expect(memberships(pick({ g: 1, rank3: 1, risk4: 1 }))).toContain("flagged");
    expect(memberships(pick({ g: 1, rank3: 1, rank2: 100 }))).toContain("rest");
    expect(memberships(pick({ g: 1, rank3: 1 }))).toContain("supported");
    expect(memberships(pick({ rank2: undefined }))).toEqual([]);
  });
  it("아무 결과도 없으면 0%로 채우지 않고, 종목 수에 관계없이 일별 평균을 구한다", () => {
    const empty = crossDay([pick({ g: 1, rank3: 1 })], new Map(), 0, new Map());
    expect(summarizeCross([empty]).upper).toEqual({ selected: 1, n: 0, days: 0, upper: null, lower: null, excess: null });
    const s = summarizeCross([empty, { upper: { selected: 1, n: 1, sum: 0.1, upper: 1, lower: 0 } },
      { upper: { selected: 100, n: 90, sum: -9, upper: 0, lower: 9 } }]);
    expect(s.upper).toEqual({ selected: 102, n: 91, days: 2, excess: 0, upper: 0.5, lower: 0.05 });
  });
  it("ML3 안에서 교차 확인한 종목이 있는 날만 기준선과 짝을 맞춘다", () => {
    const s = summarizeCross([
      { ml3All: { selected: 2, n: 2, sum: 0.02, upper: 1, lower: 0 },
        supported: { selected: 1, n: 1, sum: 0.03, upper: 1, lower: 0 } },
      { ml3All: { selected: 2, n: 2, sum: 0.6, upper: 2, lower: 0 } },
    ]);
    expect(s.supported?.vsMl3).toBeCloseTo(0.02);
    expect(s.ml3All?.excess).toBeCloseTo(0.155);
  });
});
