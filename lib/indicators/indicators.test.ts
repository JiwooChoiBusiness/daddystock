import { describe, expect, it } from "vitest";
import { disparity, ema, emaOnSeries, macd, rsi, sma } from "./index";

describe("sma", () => {
  it("워밍업 null 위치까지 정확히 계산한다", () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });
  it("period보다 짧은 입력은 전부 null", () => {
    expect(sma([1, 2], 3)).toEqual([null, null]);
  });
  it("출력 길이 = 입력 길이", () => {
    for (const p of [1, 5, 20]) {
      expect(sma(Array.from({ length: 30 }, (_, i) => i), p)).toHaveLength(30);
    }
  });
});

describe("ema", () => {
  it("SMA 시드 후 손계산 값과 일치한다", () => {
    const out = ema([2, 4, 6, 8, 12, 14, 16, 18, 20], 5);
    expect(out.slice(0, 4)).toEqual([null, null, null, null]);
    expect(out[4]).toBeCloseTo(6.4, 6); // 시드 = 첫 5개 SMA
    expect(out[5]).toBeCloseTo(8.933333, 5); // 6.4 + 2/6*(14-6.4)
    expect(out[6]).toBeCloseTo(11.288889, 5);
    expect(out[7]).toBeCloseTo(13.525926, 5);
    expect(out[8]).toBeCloseTo(15.683951, 5);
  });
  it("상수 시퀀스 → 상수", () => {
    const out = ema(new Array(20).fill(7), 5);
    expect(out[19]).toBeCloseTo(7, 10);
  });
});

describe("emaOnSeries", () => {
  it("앞쪽 null을 건너뛰고 첫 유효값부터 시드를 잡는다", () => {
    const out = emaOnSeries([null, null, 2, 4, 6, 8, 12], 5);
    expect(out.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(out[6]).toBeCloseTo(6.4, 6); // (2+4+6+8+12)/5
  });
});

describe("rsi (Wilder)", () => {
  // StockCharts 표준 예제 데이터 — Wilder smoothing이 단순평균과 갈라지는
  // 15번째 이후 값 포함 (구현 방식이 뒤바뀌면 여기서 검출)
  const data = [
    44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826,
    45.8931, 46.0328, 45.614, 46.282, 46.282, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439,
    46.2122, 46.2521, 45.7137, 46.4515, 45.7835, 45.3548, 44.0288, 44.1783, 44.2181, 44.5672,
    43.4205, 42.6628, 43.1314,
  ];
  it("문헌 값과 일치한다", () => {
    const out = rsi(data, 14);
    expect(out.slice(0, 14)).toEqual(new Array(14).fill(null));
    expect(out[14]).toBeCloseTo(70.53, 2);
    expect(out[15]).toBeCloseTo(66.32, 2);
    expect(out[16]).toBeCloseTo(66.55, 2);
    expect(out[17]).toBeCloseTo(69.41, 2);
    expect(out[19]).toBeCloseTo(57.97, 2); // Wilder smoothing 검증 포인트
  });
  it("상수 시퀀스 → 100 (avgLoss=0 경로)", () => {
    const out = rsi(new Array(20).fill(5), 14);
    expect(out[19]).toBe(100);
  });
  it("출력 길이 = 입력 길이", () => {
    expect(rsi(data, 14)).toHaveLength(data.length);
  });
});

describe("macd", () => {
  const values = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 5) * 10 + i * 0.3);
  it("macdLine = ema12 - ema26 관계식을 만족한다", () => {
    const { macdLine } = macd(values);
    const e12 = ema(values, 12);
    const e26 = ema(values, 26);
    for (let i = 0; i < values.length; i++) {
      if (e26[i] == null) expect(macdLine[i]).toBeNull();
      else expect(macdLine[i]).toBeCloseTo(e12[i]! - e26[i]!, 10);
    }
  });
  it("워밍업 인덱스: macdLine=25, signalLine=33", () => {
    const { macdLine, signalLine, histogram } = macd(values);
    expect(macdLine[24]).toBeNull();
    expect(macdLine[25]).not.toBeNull();
    expect(signalLine[32]).toBeNull();
    expect(signalLine[33]).not.toBeNull();
    expect(histogram[33]).toBeCloseTo(macdLine[33]! - signalLine[33]!, 10);
  });
});

describe("disparity", () => {
  it("close/ma*100을 그대로 계산한다", () => {
    const out = disparity([100, 110, 90], [null, 100, 100]);
    expect(out[0]).toBeNull();
    expect(out[1]).toBeCloseTo(110, 10);
    expect(out[2]).toBeCloseTo(90, 10);
  });
});
