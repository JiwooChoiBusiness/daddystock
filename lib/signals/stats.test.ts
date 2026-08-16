import { describe, expect, it } from "vitest";
import type { Candle, Signal } from "@/lib/types";
import { computeCrossStats } from "./stats";

function sig(direction: "golden" | "dead", barIndex: number, price: number, pair = { fastLabel: "5", slowLabel: "20" }): Signal {
  return { symbol: "T", type: "ma-cross", direction, pair, barIndex, time: barIndex * 86400, price };
}

const candles = (lastClose: number): Candle[] => [
  { time: 0, open: 1, high: 1, low: 1, close: lastClose, volume: 0 },
];

describe("computeCrossStats", () => {
  it("GC→DC 사이클 수익률과 승률을 집계한다", () => {
    const signals = [
      sig("golden", 1, 100), // +10%
      sig("dead", 5, 110),
      sig("golden", 8, 100), // -5%
      sig("dead", 12, 95),
    ];
    const stats = computeCrossStats(candles(95), signals)!;
    expect(stats.pairLabel).toBe("5×20");
    expect(stats.trades).toBe(2);
    expect(stats.wins).toBe(1);
    expect(stats.avgReturnPct).toBeCloseTo((10 - 5) / 2, 5);
    expect(stats.open).toBeUndefined();
  });

  it("마지막 GC 이후 DC가 없으면 진행 중 구간으로 계산한다", () => {
    const signals = [sig("golden", 1, 100)];
    const stats = computeCrossStats(candles(107), signals)!;
    expect(stats.trades).toBe(0);
    expect(stats.open).toBeDefined();
    expect(stats.open!.returnPct).toBeCloseTo(7, 5);
  });

  it("DC로 시작하면 무시하고, 연속 골든은 첫 진입을 유지한다", () => {
    const signals = [
      sig("dead", 0, 120), // 진입 전 매도 신호 — 무시
      sig("golden", 2, 100),
      sig("golden", 4, 105), // 이미 진입 중 — 무시
      sig("dead", 6, 110), // 100 → 110 = +10%
    ];
    const stats = computeCrossStats(candles(110), signals)!;
    expect(stats.trades).toBe(1);
    expect(stats.avgReturnPct).toBeCloseTo(10, 5);
  });

  it("신호가 가장 많은 쌍을 선택한다", () => {
    const p2 = { fastLabel: "20", slowLabel: "60" };
    const signals = [
      sig("golden", 1, 100),
      sig("golden", 2, 100, p2),
      sig("dead", 4, 105, p2),
      sig("golden", 6, 105, p2),
    ];
    const stats = computeCrossStats(candles(100), signals)!;
    expect(stats.pairLabel).toBe("20×60");
  });

  it("pending 신호는 제외한다", () => {
    const signals = [{ ...sig("golden", 1, 100), pending: true }];
    expect(computeCrossStats(candles(100), signals)).toBeNull();
  });
});
