// 차트 추가 지표 (2026-12-18): 볼린저(표준편차 3일·3배), OBV 14일 평균 + 9일 시그널, 두 선 크로스
import { describe, expect, it } from "vitest";
import { bollinger, crossings, envelope, obv, obvLines } from "./index";

describe("볼린저밴드 (표준편차 방식)", () => {
  it("가운데 = 3일 평균, 위·아래 = 평균 ± 3 × 표준편차(모집단)", () => {
    const b = bollinger([10, 11, 12, 13], 3, 3);
    expect(b.middle.slice(0, 2)).toEqual([null, null]);
    expect(b.middle[2]).toBeCloseTo(11);
    const sd = Math.sqrt(((10 - 11) ** 2 + 0 + (12 - 11) ** 2) / 3);
    expect(b.upper[2]).toBeCloseTo(11 + 3 * sd);
    expect(b.lower[2]).toBeCloseTo(11 - 3 * sd);
    expect(b.middle[3]).toBeCloseTo(12);
    const flat = bollinger([5, 5, 5], 3, 3);
    expect(flat.upper[2]).toBe(5); // 변동이 없으면 세 선이 겹침
  });
});

describe("엔벨로프 (3일 평균 ±3%)", () => {
  it("가운데 = 3일 평균, 위·아래 = 평균 × 1.03 / 0.97", () => {
    const e = envelope([100, 110, 120, 130], 3, 3);
    expect(e.upper.slice(0, 2)).toEqual([null, null]);
    expect(e.middle[2]).toBeCloseTo(110);
    expect(e.upper[2]).toBeCloseTo(113.3);
    expect(e.lower[2]).toBeCloseTo(106.7);
    expect(e.upper[3]).toBeCloseTo(123.6);
    expect(e.lower[3]).toBeCloseTo(116.4);
  });
});

describe("OBV", () => {
  it("오르면 거래량 더하고, 내리면 빼고, 같으면 그대로", () => {
    const c = [{ close: 10, volume: 100 }, { close: 11, volume: 50 }, { close: 10, volume: 30 }, { close: 10, volume: 70 }];
    expect(obv(c)).toEqual([0, 50, 20, 20]);
  });
  it("14일 평균 + 그 선의 9일 시그널, 워밍업은 null", () => {
    const c = Array.from({ length: 30 }, (_, i) => ({ close: 100 + i, volume: 10 })); // 매일 상승 → OBV 0,10,20,…
    const r = obvLines(c, 14, 9);
    expect(r.line[12]).toBeNull();
    expect(r.line[13]).toBeCloseTo((0 + 130) / 2); // 0~130의 평균
    expect(r.signal[20]).toBeNull();
    expect(r.signal[21]).toBeCloseTo(r.line.slice(13, 22).reduce<number>((a, v) => a + (v ?? 0), 0) / 9);
  });
});

describe("두 선 크로스", () => {
  it("아래→위 up, 위→아래 down, 붙었다 떨어지는 건 무시, 워밍업 건너뜀", () => {
    const a = [null, 1, 2, 3, 3, 4, 1, 1];
    const b = [null, 2, 2, 2, 3, 3, 3, 1];
    expect(crossings(a, b)).toEqual([{ index: 3, dir: "up" }, { index: 6, dir: "down" }]);
  });
});
