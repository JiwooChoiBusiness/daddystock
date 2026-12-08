import { describe, expect, it } from "vitest";
import touchJson from "./touch.json";
import { atr14, krxTick, suggestStop, touchOdds, type TouchTable } from "./touch";

const T = touchJson as unknown as TouchTable;

describe("목표가·손절가 닿을 확률", () => {
  it("멀수록 덜 닿고, 셋의 합은 1", () => {
    const near = touchOdds(T, 10000, 0.03, 10300, 9700)!; // 위아래 1σ
    const far = touchOdds(T, 10000, 0.03, 11200, 9700)!; // 위 4σ
    expect(near.targetFirst!).toBeGreaterThan(far.targetFirst!);
    expect(near.targetFirst! + near.stopFirst! + near.neither!).toBeCloseTo(1, 6);
    expect(near.targetFirst!).toBeGreaterThan(0.3);
    expect(near.targetFirst!).toBeLessThan(0.6);
  });
  it("하나만 있으면 '한 번이라도 닿을' 확률, 이미 넘었으면 표시", () => {
    const t = touchOdds(T, 10000, 0.03, 10600)!;
    expect(t.targetTouch!).toBeGreaterThan(0);
    expect(t.targetTouch!).toBeLessThan(1);
    expect(touchOdds(T, 10000, 0.03, 9900)!.targetReached).toBe(true);
    expect(touchOdds(T, 10000, 0.03, undefined, 10100)!.stopReached).toBe(true);
    expect(touchOdds(T, 10000, null, 11000)).toBeNull();
  });
});

describe("손절가 제안", () => {
  it("평균 진폭(ATR)과 호가 단위", () => {
    const c = Array.from({ length: 20 }, (_, i) => ({ time: i, open: 100, high: 102, low: 98, close: 100, volume: 1 }));
    expect(atr14(c)).toBeCloseTo(4);
    expect(atr14(c.slice(0, 10))).toBeNull();
    expect(krxTick(25000)).toBe(50);
    expect(suggestStop(25000, 600, true)).toBe(23800);
    expect(suggestStop(150.5, 2, false)).toBe(146.5);
  });
});
