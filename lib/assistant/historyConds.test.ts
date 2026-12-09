import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { applyFlows, applyHistory, buildSeries } from "./historyConds";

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
