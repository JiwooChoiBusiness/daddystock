import { describe, expect, it } from "vitest";
import { interp, percentile, typicalMoves, type Calib } from "./prob";

const calib: Calib = {
  fitFrom: "", fitTo: "", grid: [0, 0.5, 1], up: [0.4, 0.5, 0.7], beat: [0.3, 0.5, 0.65], med: [0.35, 0.5, 0.6], zpos: 0.8, zneg: -0.75,
  check: { up: { calibErr: 0.02, brier: 0.24, brierBase: 0.25, passed: true, recentMonthlyErr: 0.05 }, beat: { calibErr: 0.01, brier: 0.24, brierBase: 0.25, passed: true, recentMonthlyErr: 0.02 }, med: { calibErr: 0.01, brier: 0.24, brierBase: 0.25, passed: true, recentMonthlyErr: 0.02 } },
};

describe("ML 확률", () => {
  it("보간·끝값", () => {
    expect(interp(calib.grid, calib.up, 0.75)).toBeCloseTo(0.6);
    expect(interp(calib.grid, calib.up, -1)).toBe(0.4);
    expect(interp(calib.grid, calib.up, 2)).toBe(0.7);
  });
  it("백분위는 파이썬 rank(pct=True)와 같음", () => {
    expect(percentile([1, 2, 3, 4], 4)).toBe(1);
    expect(percentile([1, 2, 3, 4], 1)).toBe(0.25);
    expect(percentile([1, 2, 2, 4], 2)).toBe(0.625);
  });
  it("보통 크기", () => {
    const m = typicalMoves(calib, 0.02);
    expect(m.up).toBeCloseTo(0.8 * 0.02 * Math.sqrt(5));
    expect(m.down).toBeLessThan(0);
  });
});
