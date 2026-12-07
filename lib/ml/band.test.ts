import { describe, expect, it } from "vitest";
import { nextBusinessTimes, sigma20 } from "./band";

describe("sigma20", () => {
  const candles = Array.from({ length: 30 }, (_, i) => ({ time: i, open: 100, high: 101, low: 99, close: 100 * (1 + (i % 2 ? 0.01 : -0.01)), volume: 1 }));
  it("최근 20개 일간 수익률의 표본 표준편차", () => {
    const s = sigma20(candles)!;
    expect(s).toBeGreaterThan(0.015);
    expect(s).toBeLessThan(0.03);
  });
  it("봉이 21개 미만이면 없음", () => {
    expect(sigma20(candles.slice(0, 10))).toBeNull();
  });
});

describe("nextBusinessTimes", () => {
  it("주말을 건너뛴 5영업일", () => {
    const fri = Date.parse("2026-11-27T00:00:00Z") / 1000;
    const t = nextBusinessTimes(fri, 32400, 5);
    expect(t).toHaveLength(5);
    expect(new Date((t[0] + 32400) * 1000).getUTCDay()).toBe(1);
  });
});
