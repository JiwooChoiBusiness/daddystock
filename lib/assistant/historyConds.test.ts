import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { applyFlows, applyHistory, buildSeries, maPair } from "./historyConds";

/** 종가 배열 → 일봉 스냅샷들 (시가 = 전날 종가, 고가·저가 = 종가 ±1%) */
function days(series: Record<string, number[]>, extra: Record<string, Partial<KrxDailyRow>[]> = {}) {
  const n = Object.values(series)[0].length;
  return Array.from({ length: n }, (_, i) => ({
    rows: Object.entries(series).map(([code, c]) => {
      const prev = i ? c[i - 1] : c[i];
      return {
        market: "KOSPI" as const, code, name: code, close: c[i], change: c[i] - prev, changePct: i ? ((c[i] / prev) - 1) * 100 : 0, sector: "",
        open: prev, high: c[i] * 1.01, low: c[i] * 0.99, volume: 1000, tradeValue: 1e9, ...(extra[code]?.[i] ?? {}),
      };
    }),
  }));
}
const run = (d: ReturnType<typeof days>, a: Parameters<typeof applyHistory>[1]) => applyHistory(buildSeries(d, new Set(d[0].rows.map((r) => r.code))), a);

describe("만능 검색 이력 조건", () => {
  it("골든크로스: 오늘 5일선이 20일선을 위로", () => {
    const down = Array.from({ length: 30 }, (_, i) => 100 - i * 0.5); // 계속 내림
    const cross = [...down.slice(0, 28), 100, 106]; // 마지막 이틀 급등
    const r = run(days({ A: cross, B: down }), { maCross: "golden" });
    expect([...r.keep]).toEqual(["A"]);
    expect(r.conds[0]).toContain("골든크로스");
  });

  it("이평선 기간은 2~120일 아무 값 — '5일 10일 골든크로스'가 5·20으로 바뀌지 않음 (2026-12-11 기록)", () => {
    expect(maPair(5, 10)).toEqual([5, 10]);
    expect(maPair(3, 5)).toEqual([3, 5]);
    expect(maPair(20, 5)).toEqual([5, 20]);
    expect(maPair(undefined, undefined)).toEqual([5, 20]);
    expect(maPair(20, undefined)).toEqual([20, 60]);
    expect(maPair(10, 10)).toEqual([10, 20]);
    expect(maPair(1, 500)).toEqual([5, 20]);
    const down = Array.from({ length: 30 }, (_, i) => 100 - i * 0.5);
    const c = [...down.slice(0, 28), 87.5, 97]; // 5일선이 10일선은 뚫었지만 20일선은 아직
    const r510 = run(days({ A: c }), { maCross: "golden", maFast: 5, maSlow: 10 });
    expect([...r510.keep]).toEqual(["A"]);
    expect(r510.conds[0]).toContain("5일선이 10일선을");
    expect([...run(days({ A: c }), { maCross: "golden", maFast: 5, maSlow: 20 }).keep]).toEqual([]);
  });

  it("N일 하락 후 오늘 반등: 어제까지 5일 −20% 이하 + (오늘 조건은 기존 오늘 등락 조건과 함께)", () => {
    const a = [100, 100, 100, 100, 95, 90, 85, 80, 78, 84]; // 어제까지 5일 −22%
    const b = [100, 100, 100, 100, 99, 98, 97, 96, 95, 100];
    const r = run(days({ A: a, B: b }), { priorDays: 5, maxPriorReturnPct: -20 });
    expect([...r.keep]).toEqual(["A"]);
    expect(r.extra.get("앞5일%")!.get("A")).toBeLessThan(-20);
  });

  it("어제까지 3일 이상 연속 하락", () => {
    const r = run(days({ A: [10, 10, 9, 8, 7, 8], B: [10, 10, 9, 10, 9, 10] }), { priorDownStreak: 3 });
    expect([...r.keep]).toEqual(["A"]);
  });

  it("오늘이 10일 중 최저 (장중 저가)", () => {
    const r = run(days({ A: [20, 19, 18, 17, 16, 15, 14, 13, 12, 11], B: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19] }), { lowestInDays: 10 });
    expect([...r.keep]).toEqual(["A"]);
  });

  it("윗꼬리 (장중 올랐다 밀림) + 어제 음봉", () => {
    const d = days({ A: [100, 98, 99], B: [100, 102, 103] }, { A: [{}, {}, { high: 110 }] });
    const r = run(d, { minUpperWickPct: 5, prevCandle: "bearish" });
    expect([...r.keep]).toEqual(["A"]);
  });

  it("시가 대비 저가 −5% · 고가 대비 종가 −5% (꼬리와 다른 조건, 부호를 잘못 줘도 '낮음'으로)", () => {
    // A: 시가 100 → 저가 94 → 종가 99 (아랫꼬리는 5% 남짓이지만 시가 대비 저가 −6%)
    // B: 시가 100 → 고가 108 → 종가 101 (고가 대비 종가 −6.5%)
    const d = days({ A: [100, 100, 99], B: [100, 100, 101] }, { A: [{}, {}, { open: 100, low: 94, high: 100 }], B: [{}, {}, { open: 100, high: 108, low: 100 }] });
    expect([...run(d, { maxLowVsOpenPct: -5 }).keep]).toEqual(["A"]);
    expect([...run(d, { maxLowVsOpenPct: 5 }).keep]).toEqual(["A"]);
    expect([...run(d, { maxCloseVsHighPct: -5 }).keep]).toEqual(["B"]);
    expect(run(d, { maxLowVsOpenPct: -5 }).conds[0]).toContain("장중 저가가 시가보다 5% 이상 낮음");
  });

  it("아랫꼬리가 몸통의 3배 이상 (망치형)", () => {
    // A: 시가 100 종가 101(몸통 1) 저가 96(아랫꼬리 4) → 4배 / B: 시가 100 종가 104(몸통 4) 저가 98(아랫꼬리 2) → 0.5배
    const d = days({ A: [100, 100, 101], B: [100, 100, 104] }, { A: [{}, {}, { open: 100, low: 96, high: 101 }], B: [{}, {}, { open: 100, low: 98, high: 104 }] });
    const r = run(d, { minLowerWickToBody: 3 });
    expect([...r.keep]).toEqual(["A"]);
    expect(r.extra.get("아랫꼬리/몸통")!.get("A")).toBe(4);
  });

  it("거래량 배수 범위 + 거래량 연속 감소", () => {
    const vol = (xs: number[]) => xs.map((v) => ({ volume: v, tradeValue: v * 1e6 }));
    const d = days({ A: Array(25).fill(100), B: Array(25).fill(100) }, { A: vol([...Array(24).fill(100), 700]), B: vol([...Array(22).fill(100), 90, 80, 70]) });
    expect([...run(d, { minVolRatio: 5, maxVolRatio: 9, volumeBasis: "volume" }).keep]).toEqual(["A"]);
    expect([...run(d, { volumeDownDays: 3 }).keep]).toEqual(["B"]);
  });

  it("외국인·기관 동시 순매수 금액", () => {
    const f = (code: string, fo: number, ins: number) => ({ market: "KOSPI" as const, code, name: code, foreign: [fo * 1e8, 0] as [number, number], institution: [ins * 1e8, 0] as [number, number] });
    const flows = [{ basDd: "1", savedAt: 0, rows: [f("A", 120, 110), f("B", 300, 20)] }];
    const r = applyFlows(flows, { minForeignNetEok: 100, minInstNetEok: 100 });
    expect([...r.keep]).toEqual(["A"]);
    expect(applyFlows(flows, { minForeignInstNetEok: 300 }).keep.has("B")).toBe(true);
  });
});
