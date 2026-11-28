import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "./openapi";
import { buildMoversMessage, DEFAULT_MOVERS_PREFS, formatMoverLine, selectMovers } from "./movers";

const row = (market: "KOSPI" | "KOSDAQ", name: string, close: number, change: number, changePct: number): KrxDailyRow => ({
  market,
  code: "000000",
  name,
  close,
  change,
  changePct,
  sector: "",
});

const rows: KrxDailyRow[] = [
  row("KOSPI", "삼성전자", 71900, 1500, 2.13),
  row("KOSPI", "SK하이닉스", 180000, -9000, -4.76),
  row("KOSPI", "현대차", 250000, 2000, 0.81), // 기준 미달
  row("KOSPI", "미래에셋스팩5호", 2100, 300, 16.67), // 스팩 제외
  row("KOSDAQ", "에코프로비엠", 116700, 12000, 11.46),
  row("KOSDAQ", "알테오젠", 400000, -8500, -2.08),
  row("KOSDAQ", "펄어비스", 30000, 590, 2.0), // 경계값 포함
];

describe("selectMovers", () => {
  it("시장별로 ±기준 이상만, 스팩 제외, 큰 순서로 정렬", () => {
    const [kospi, kosdaq] = selectMovers(rows, DEFAULT_MOVERS_PREFS);
    expect(kospi.market).toBe("KOSPI");
    expect(kospi.up.map((r) => r.name)).toEqual(["삼성전자"]);
    expect(kospi.down.map((r) => r.name)).toEqual(["SK하이닉스"]);
    expect(kosdaq.up.map((r) => r.name)).toEqual(["에코프로비엠", "펄어비스"]);
    expect(kosdaq.down.map((r) => r.name)).toEqual(["알테오젠"]);
  });

  it("끈 시장은 제외", () => {
    const out = selectMovers(rows, { ...DEFAULT_MOVERS_PREFS, markets: { KOSPI: false, KOSDAQ: true } });
    expect(out.map((m) => m.market)).toEqual(["KOSDAQ"]);
  });
});

describe("formatMoverLine", () => {
  it("종목명 / 종가 / 등락 / 등락률", () => {
    expect(formatMoverLine(rows[0])).toBe("삼성전자 71,900 +1,500 +2.13%");
    expect(formatMoverLine(rows[1])).toBe("SK하이닉스 180,000 -9,000 -4.76%");
  });
});

describe("buildMoversMessage", () => {
  it("코스피·코스닥 나눠서 요약", () => {
    const msg = buildMoversMessage("20261127", selectMovers(rows, DEFAULT_MOVERS_PREFS), 2);
    expect(msg).toContain("[11/27 국장 ±2% 급등락]");
    expect(msg).toContain("■ 코스피 ▲1 ▼1");
    expect(msg).toContain("■ 코스닥 ▲2 ▼1");
    expect(msg).toContain("삼성전자 71,900 +1,500 +2.13%");
    expect(msg.length).toBeLessThanOrEqual(200);
  });

  it("종목이 많으면 200자 안에서 자르고 '외 N종목' 표시", () => {
    const many = Array.from({ length: 60 }, (_, i) => row("KOSDAQ", `테스트종목${i}`, 10000, 500, 5 + i / 10));
    const msg = buildMoversMessage("20261127", selectMovers(many, DEFAULT_MOVERS_PREFS), 2);
    expect(msg.length).toBeLessThanOrEqual(200);
    expect(msg).toMatch(/외 \d+종목 · 전체 보기$/);
  });

  it("해당 종목이 없으면 안내 문구", () => {
    const msg = buildMoversMessage("20261127", selectMovers([rows[2]], DEFAULT_MOVERS_PREFS), 2);
    expect(msg).toContain("조건에 맞는 종목이 없어요");
  });
});
