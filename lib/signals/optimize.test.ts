import { describe, expect, it } from "vitest";
import type { Candle } from "@/lib/types";
import {
  GAP_SWEEP_VALUES,
  MIN_TRADES_CONSERVATIVE,
  optimizeGapFilter,
  pickAggressive,
  pickConservative,
  type FilterCandidate,
} from "./optimize";

const cand = (
  minGapPct: number,
  trades: number,
  wins: number,
  cumulativeReturnPct: number
): FilterCandidate => ({
  minGapPct,
  trades,
  wins,
  winRatePct: trades > 0 ? (wins / trades) * 100 : 0,
  cumulativeReturnPct,
});

describe("pickConservative", () => {
  it("거래 5회 이상 중 승률 최대를 고른다 (표본 부족 착시 제외)", () => {
    const picked = pickConservative([
      cand(0.0, 20, 10, 15), // 50%
      cand(0.3, 10, 7, 20), // 70% ← 당첨
      cand(0.6, 2, 2, 8), // 100%지만 2회 — 제외
    ]);
    expect(picked?.minGapPct).toBe(0.3);
  });

  it("승률 동률이면 거래 수 많은 쪽", () => {
    const picked = pickConservative([cand(0.1, 10, 6, 10), cand(0.2, 20, 12, 12)]);
    expect(picked?.minGapPct).toBe(0.2);
  });

  it("후보가 전부 표본 부족이면 null", () => {
    expect(pickConservative([cand(0.5, MIN_TRADES_CONSERVATIVE - 1, 4, 30)])).toBeNull();
  });
});

describe("pickAggressive", () => {
  it("최대 거래 수의 절반 이상 중 누적 수익 최대를 고른다", () => {
    const picked = pickAggressive([
      cand(0.0, 20, 9, 18),
      cand(0.2, 14, 8, 31), // 14 >= 10 ← 당첨
      cand(0.5, 6, 5, 45), // 수익 최고지만 6 < 10 — 제외
    ]);
    expect(picked?.minGapPct).toBe(0.2);
  });

  it("거래가 전혀 없으면 null", () => {
    expect(pickAggressive([cand(0.1, 0, 0, 0)])).toBeNull();
  });
});

describe("optimizeGapFilter (통합 스모크)", () => {
  it("사이클이 있는 시세에서 17개 후보와 추천을 만든다", () => {
    // 사인파 + 상승 추세: 크로스가 주기적으로 발생
    const closes = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 8) * 12 + i * 0.05);
    const candles: Candle[] = closes.map((c, i) => ({
      time: 1700000000 + i * 86400,
      open: c,
      high: c + 1,
      low: c - 1,
      close: c,
      volume: 1000,
    }));
    const maLines = [
      { id: "a", period: 3, type: "SMA" as const, color: "#fff", visible: true },
      { id: "b", period: 10, type: "SMA" as const, color: "#fff", visible: true },
    ];
    const rec = optimizeGapFilter("TEST", candles, maLines, 1);
    expect(rec).not.toBeNull();
    expect(rec!.candidates).toHaveLength(GAP_SWEEP_VALUES.length);
    expect(rec!.pairLabel).toBe("3×10");
    // 필터를 올리면 거래 수는 늘 수 없다 (단조 비증가)
    for (let i = 1; i < rec!.candidates.length; i++) {
      expect(rec!.candidates[i].trades).toBeLessThanOrEqual(rec!.candidates[i - 1].trades);
    }
    // 필터 0%에서 충분한 거래가 있어야 스모크로 의미 있음
    expect(rec!.candidates[0].trades).toBeGreaterThanOrEqual(5);
    expect(rec!.conservative).not.toBeNull();
    expect(rec!.aggressive).not.toBeNull();
  });
});
