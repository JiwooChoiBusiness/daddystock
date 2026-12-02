import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "./openapi";
import { selectFlowStreaks, type FlowRow, type FlowSnapshot } from "./flows";

const snap = (basDd: string, rows: FlowRow[]): FlowSnapshot => ({ basDd, rows, savedAt: 0 });
const f = (market: "KOSPI" | "KOSDAQ", code: string, name: string, foreign?: number, individual?: number): FlowRow => ({
  market,
  code,
  name,
  ...(foreign != null ? { foreign: [foreign, Math.round(foreign / 1000)] as [number, number] } : {}),
  ...(individual != null ? { individual: [individual, 1] as [number, number] } : {}),
});
const price = (market: "KOSPI" | "KOSDAQ", code: string, name: string, changePct: number): KrxDailyRow => ({
  market,
  code,
  name,
  close: 10000,
  change: changePct * 100,
  changePct,
  sector: "",
});

const d1 = snap("20261125", [
  f("KOSPI", "005930", "삼성전자", 1e9, -1e9),
  f("KOSPI", "000660", "SK하이닉스", -5e8),
  f("KOSPI", "005380", "현대차", 2e8),
  f("KOSDAQ", "247540", "에코프로비엠", 3e8),
]);
const d2 = snap("20261126", [
  f("KOSPI", "005930", "삼성전자", 2e9, -2e9),
  f("KOSPI", "000660", "SK하이닉스", -1e9),
  f("KOSPI", "005380", "현대차", 4e8),
  f("KOSPI", "900001", "미래에셋스팩5호", 1e8),
  f("KOSDAQ", "247540", "에코프로비엠", 1e8),
]);
const d3 = snap("20261127", [
  f("KOSPI", "005930", "삼성전자", 5e8, -5e8),
  f("KOSPI", "000660", "SK하이닉스", -2e9),
  f("KOSPI", "005380", "현대차", 9e8),
  f("KOSPI", "900001", "미래에셋스팩5호", 1e8),
  f("KOSPI", "069500", "KODEX 200", 5e9), // ETF — 시세 목록에 없음
  f("KOSDAQ", "247540", "에코프로비엠", -1e8), // 순매수→순매도: 제외
  f("KOSDAQ", "196170", "알테오젠"), // 외국인 거래 없음
]);
const prices = [
  price("KOSPI", "005930", "삼성전자", 1.2),
  price("KOSPI", "000660", "SK하이닉스", -2.1),
  price("KOSPI", "005380", "현대차", 0.5),
  price("KOSPI", "900001", "미래에셋스팩5호", 0),
  price("KOSDAQ", "247540", "에코프로비엠", -1),
  price("KOSDAQ", "196170", "알테오젠", 3),
];

describe("selectFlowStreaks (연속 순매수·순매도)", () => {
  it("정확히 N일만, 마지막 날 금액 순 정렬", () => {
    const [kospi, kosdaq] = selectFlowStreaks([d1, d2, d3], "foreign", 3, prices);
    expect(kospi.buy.map((r) => r.name)).toEqual(["현대차", "삼성전자"]); // 마지막 날 9억 > 5억
    expect(kospi.sell.map((r) => r.name)).toEqual(["SK하이닉스"]);
    expect(kosdaq.buy).toEqual([]);
    expect(kosdaq.sell).toEqual([]);
    // 3일 내내 같은 방향인 종목은 2일 목록에는 나오지 않는다
    const [k2] = selectFlowStreaks([d1, d2, d3], "foreign", 2, prices);
    expect(k2.buy).toEqual([]);
    expect(k2.sell).toEqual([]);
  });

  it("스팩·ETF(시세 목록에 없는 종목) 제외", () => {
    const [kospi] = selectFlowStreaks([d1, d2, d3], "foreign", 2, prices);
    const names = kospi.buy.map((r) => r.name);
    expect(names).not.toContain("미래에셋스팩5호");
    expect(names).not.toContain("KODEX 200");
  });

  it("누적 금액·실제 연속 일수·시세 결합", () => {
    const [kospi] = selectFlowStreaks([d1, d2, d3], "foreign", 3, prices);
    const s = kospi.buy.find((r) => r.name === "삼성전자")!;
    expect(s.sumValue).toBe(3.5e9); // 3일 합계
    expect(s.lastValue).toBe(5e8);
    expect(s.streakLength).toBe(3);
    expect(s.changePct).toBe(1.2);
  });

  it("투자자별로 따로 판정", () => {
    const [kospi] = selectFlowStreaks([d1, d2, d3], "individual", 3, prices);
    expect(kospi.sell.map((r) => r.name)).toEqual(["삼성전자"]);
    expect(kospi.buy).toEqual([]);
  });

  it("데이터 일수가 부족하면 빈 결과", () => {
    expect(selectFlowStreaks([d3], "foreign", 2, prices)).toEqual([]);
  });
});

describe("외국인+기관 동시", () => {
  const fi = (code: string, name: string, foreign: number, institution: number): FlowRow => ({
    market: "KOSPI",
    code,
    name,
    foreign: [foreign, 1],
    institution: [institution, 1],
  });
  const a = snap("20261126", [fi("005930", "삼성전자", 1e9, 2e8), fi("000660", "SK하이닉스", -1e9, -3e8), fi("005380", "현대차", 1e9, -1e8)]);
  const b = snap("20261127", [fi("005930", "삼성전자", 5e8, 1e8), fi("000660", "SK하이닉스", -2e9, -1e8), fi("005380", "현대차", 2e9, 3e8)]);

  it("매일 둘 다 같은 방향일 때만, 금액은 합계", () => {
    const [kospi] = selectFlowStreaks([a, b], "foreignInst", 2, prices);
    expect(kospi.buy.map((r) => r.name)).toEqual(["삼성전자"]); // 현대차는 첫날 기관 순매도
    expect(kospi.sell.map((r) => r.name)).toEqual(["SK하이닉스"]);
    expect(kospi.buy[0].sumValue).toBe(1e9 + 2e8 + 5e8 + 1e8);
    expect(kospi.buy[0].lastValue).toBe(6e8);
  });
});
