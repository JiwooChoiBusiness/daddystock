import { describe, expect, it } from "vitest";
import { buildBand } from "./band";

const t = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const Q = { "0.1": -1.26, "0.25": -0.66, "0.5": -0.11, "0.75": 0.5, "0.9": 1.3 };

describe("buildBand", () => {
  const candles = Array.from({ length: 30 }, (_, i) => ({ time: t("2026-10-01") + i * 86400, open: 100, high: 101, low: 99, close: 100 * (1 + (i % 2 ? 0.01 : -0.01)), volume: 1 }));

  it("주말을 건너뛴 5영업일, 바깥 범위가 안쪽 범위를 감싸고 점점 넓어진다", () => {
    const last = { ...candles[candles.length - 1], time: t("2026-11-27") }; // 금요일
    const b = buildBand([...candles.slice(0, -1), last], 32400, Q)!;
    expect(b).toHaveLength(6);
    expect(new Date((b[1].time + 32400) * 1000).getUTCDay()).toBe(1); // 다음 월요일
    for (const p of b.slice(1)) expect(p.q10 < p.q25 && p.q25 < p.q75 && p.q75 < p.q90).toBe(true);
    expect(b[5].q90 - b[5].q10).toBeGreaterThan(b[1].q90 - b[1].q10);
  });

  it("봉이 21개 미만이면 없음", () => {
    expect(buildBand(candles.slice(0, 10), 32400, Q)).toBeNull();
  });
});
