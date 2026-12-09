import { describe, expect, it } from "vitest";
import { summarizeToday } from "./today";

const row = (code: string, changePct: number, name = code) => ({ market: "KOSPI" as const, code, name, close: 1000, change: 0, changePct, sector: "", tradeValue: 1e9 });

describe("오늘 장 요약", () => {
  it("오른·내린 수, 지수, 외국인·기관 순매수 상위 (같은 날만)", () => {
    const prices = { basDd: "20261208", savedAt: 0, rows: [row("000001", 1.2, "가"), row("000002", -0.5, "나"), row("000003", 0, "다")] };
    const flows = { basDd: "20261208", savedAt: Date.parse("2026-12-08T13:00:00Z"), rows: [
      { market: "KOSPI" as const, code: "000001", name: "가", foreign: [3e10, 0] as [number, number], institution: [-1e9, 0] as [number, number] },
      { market: "KOSPI" as const, code: "000002", name: "나", foreign: [1e9, 0] as [number, number], institution: [5e9, 0] as [number, number] },
    ] };
    const index = { basDd: "20261208", savedAt: 0, rows: [{ family: "KOSPI" as const, name: "코스피", close: 2700.5, change: 10, changePct: 0.37, open: 0, high: 0, low: 0, tradeValue: 0, mktcap: 0 }] };
    const t = summarizeToday(prices, flows, index);
    expect(t.counts).toEqual({ up: 1, down: 1, flat: 1 });
    expect(t.indices).toEqual([{ name: "코스피", close: 2700.5, changePct: 0.37 }]);
    expect(t.foreignTop.map((x) => [x.name, x.eok])).toEqual([["가", 300], ["나", 10]]);
    expect(t.instTop.map((x) => x.name)).toEqual(["나"]);
    expect(t.flowsFinal).toBe(true); // 22시(KST) 저장
    expect(summarizeToday(prices, { ...flows, basDd: "20261207" }, null).foreignTop).toEqual([]);
  });
});
