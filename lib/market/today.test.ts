import { describe, expect, it } from "vitest";
import { summarizeToday } from "./today";

const row = (code: string, changePct: number, name = code) => ({ market: "KOSPI" as const, code, name, close: 1000, change: 0, changePct, sector: "", tradeValue: 1e9 });

describe("마감 시황 요약", () => {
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
    // 투자자별 시장 합계(억원), 지표 없으면 신고가 수는 비움
    expect(t.marketFlows[0]).toEqual({ market: "KOSPI", foreign: 310, institution: 40, individual: 0 });
    expect(t.extremes).toEqual({ upper: 0, lower: 0 });
    expect(t.sectors).toBeNull();
  });

  it("상한가·하한가·52주 신고가 수, 업종 등락(시총 가중) 상위·하위 3", () => {
    const rows = [
      { ...row("100001", 29.97), mktcap: 1e11 },
      { ...row("100002", -29.9), mktcap: 1e11 },
      ...Array.from({ length: 35 }, (_, k) => ({ ...row(String(200000 + k), (k % 7) - 3), mktcap: 1e11 * (1 + (k % 5)) })),
      { ...row("900001", 5, "가나스팩1호"), mktcap: 1e10 },
    ];
    const prices = { basDd: "20261209", savedAt: 0, rows };
    const derived = { basDd: "20261209", savedAt: 0, rows: [
      { market: "KOSPI" as const, code: "100001", days: 250, newHigh52: true },
      { market: "KOSPI" as const, code: "100002", days: 250, newLow52: true },
      { market: "KOSPI" as const, code: "900001", days: 250, newHigh52: true }, // 스팩은 셈에서 뺌
    ] };
    const inds = ["반도체", "증권", "조선", "화장품", "바이오", "2차전지", "음식료"];
    const meta = { basDd: "20261209", savedAt: 0, rows: Object.fromEntries(rows.slice(2).map((r, k) => [r.code, { ind: inds[k % 7] }])) };
    const t = summarizeToday(prices, null, null, derived, meta);
    expect(t.extremes).toEqual({ upper: 1, lower: 1, high52: 1, low52: 1 });
    // 업종 k%7이 같은 종목은 등락률도 같음 → 업종 등락 = (k%7)−3, 지도는 시가총액 큰 순
    const map = t.sectors!.map;
    expect(map).toHaveLength(7);
    expect(map.find((m) => m.name === "음식료")?.changePct).toBe(3);
    expect(map.find((m) => m.name === "반도체")?.changePct).toBe(-3);
    expect(map.every((m, i) => i === 0 || map[i - 1].mktcap >= m.mktcap)).toBe(true);
    expect(t.sectors?.tvTop?.share).toBe(14); // 업종마다 5종목 × 거래대금 10억 → 5/35
    expect(t.sectors?.foreignTop).toBeNull(); // 수급 없음
    // 외국인·기관이 가장 많이 산 업종 (같은 날 수급만)
    const flows = { basDd: "20261209", savedAt: 0, rows: [
      { market: "KOSPI" as const, code: "200002", name: "x", foreign: [3e11, 0] as [number, number], institution: [-1e10, 0] as [number, number] },
      { market: "KOSPI" as const, code: "200003", name: "y", foreign: [1e10, 0] as [number, number], institution: [8e10, 0] as [number, number] },
    ] };
    const t2 = summarizeToday(prices, flows, null, derived, meta);
    expect(t2.sectors?.foreignTop).toEqual({ name: "조선", eok: 3000 }); // 200002 → k=2 → 조선
    expect(t2.sectors?.instTop).toEqual({ name: "화장품", eok: 800 }); // 200003 → k=3 → 화장품
    // 지표 날짜가 다르면 신고가 수 없음
    expect(summarizeToday(prices, null, null, { ...derived, basDd: "20261208" }, null).extremes).toEqual({ upper: 1, lower: 1 });
  });
});
