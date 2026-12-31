import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "./openapi";
import { buildMoversMessage, DEFAULT_MOVERS_PREFS, formatMoverLine, selectMovers } from "./movers";

const row = (market: "KOSPI" | "KOSDAQ", code: string, name: string, close: number, change: number, changePct: number): KrxDailyRow => ({
  market,
  code,
  name,
  close,
  change,
  changePct,
  sector: "",
});

// 전전날 (D-1)
const day1: KrxDailyRow[] = [
  row("KOSPI", "005930", "삼성전자", 70400, 700, 1.0),
  row("KOSPI", "000660", "SK하이닉스", 189000, -1000, -0.53),
  row("KOSPI", "005380", "현대차", 248000, 3000, 1.22),
  row("KOSPI", "900001", "미래에셋스팩5호", 1800, 50, 2.86),
  row("KOSPI", "900002", "가나증권제14호기업인수목적", 1800, 50, 2.86),
  row("KOSDAQ", "247540", "에코프로비엠", 104700, -300, -0.29),
  row("KOSDAQ", "196170", "알테오젠", 408500, -1500, -0.37),
  row("KOSDAQ", "263750", "펄어비스", 29410, 0, 0), // 보합 — 연속 끊김
];
// 전날 (D)
const day2: KrxDailyRow[] = [
  row("KOSPI", "005930", "삼성전자", 71900, 1500, 2.13), // 2일 연속 상승
  row("KOSPI", "000660", "SK하이닉스", 180000, -9000, -4.76), // 2일 연속 하락
  row("KOSPI", "005380", "현대차", 246000, -2000, -0.81), // 상승→하락: 제외
  row("KOSPI", "900001", "미래에셋스팩5호", 2100, 300, 16.67), // 스팩 제외
  row("KOSPI", "900002", "가나증권제14호기업인수목적", 2100, 300, 16.67), // 이름에 '스팩'이 없는 스팩
  row("KOSDAQ", "247540", "에코프로비엠", 116700, 12000, 11.46), // 하락→상승: 제외
  row("KOSDAQ", "196170", "알테오젠", 400000, -8500, -2.08), // 2일 연속 하락
  row("KOSDAQ", "263750", "펄어비스", 30000, 590, 2.0), // 보합→상승: 제외
  row("KOSDAQ", "999999", "신규상장", 10000, 1000, 11.11), // 전날 데이터 없음: 제외
];

describe("selectMovers (연속 상승·하락)", () => {
  it("2일 연속 같은 방향만, 스팩·보합·신규상장 제외", () => {
    const [kospi, kosdaq] = selectMovers([day1, day2], DEFAULT_MOVERS_PREFS);
    expect(kospi.up.map((r) => r.name)).toEqual(["삼성전자"]);
    expect(kospi.down.map((r) => r.name)).toEqual(["SK하이닉스"]);
    expect(kosdaq.up).toEqual([]);
    expect(kosdaq.down.map((r) => r.name)).toEqual(["알테오젠"]);
  });

  it("누적 등락률 계산 (복리)", () => {
    const [kospi] = selectMovers([day1, day2], DEFAULT_MOVERS_PREFS);
    expect(kospi.up[0].streakPct).toBeCloseTo((1.01 * 1.0213 - 1) * 100, 6);
  });

  it("정확히 N일만: 2일 조건에서 3일째 상승은 빠지고, 그 전날이 반대면 포함", () => {
    const day0 = [row("KOSPI", "005930", "삼성전자", 69700, 200, 0.29), row("KOSPI", "000660", "SK하이닉스", 190000, 1000, 0.53)];
    const [kospi] = selectMovers([day0, day1, day2], DEFAULT_MOVERS_PREFS); // 2일 조건, 3일치 데이터
    expect(kospi.up.find((r) => r.name === "삼성전자")).toBeUndefined(); // 3일째 상승 → 3일 쪽
    expect(kospi.down.find((r) => r.name === "SK하이닉스")?.streakLength).toBe(2); // 그 전날 상승 → 딱 2일
    const [k3] = selectMovers([day0, day1, day2], { ...DEFAULT_MOVERS_PREFS, streakDays: 3 });
    expect(k3.up.map((r) => r.name)).toEqual(["삼성전자"]);
  });

  it("데이터 일수가 연속 일수보다 적으면 빈 결과", () => {
    expect(selectMovers([day2], DEFAULT_MOVERS_PREFS)).toEqual([]);
  });

  it("3일 연속 설정 시 최근 3일을 본다", () => {
    const day0 = [row("KOSPI", "005930", "삼성전자", 69700, 200, 0.29), row("KOSPI", "000660", "SK하이닉스", 190000, 1000, 0.53)];
    const [kospi] = selectMovers([day0, day1, day2], { ...DEFAULT_MOVERS_PREFS, streakDays: 3 });
    expect(kospi.up.map((r) => r.name)).toEqual(["삼성전자"]);
    expect(kospi.down).toEqual([]); // 하이닉스는 3일 전 상승
  });

  it("기본 정렬은 전일 등락률 순 (누적이 더 커도 전일 기준)", () => {
    const a1 = [row("KOSPI", "1", "A", 100, 10, 10), row("KOSPI", "2", "B", 100, 1, 1)];
    const a2 = [row("KOSPI", "1", "A", 101, 1, 1), row("KOSPI", "2", "B", 105, 5, 5)];
    const [kospi] = selectMovers([a1, a2], DEFAULT_MOVERS_PREFS);
    expect(kospi.up.map((r) => r.name)).toEqual(["B", "A"]); // A 누적 11.1% > B 6.05%지만 전일은 B가 큼
  });

  it("끈 시장은 제외", () => {
    const out = selectMovers([day1, day2], { ...DEFAULT_MOVERS_PREFS, markets: { KOSPI: false, KOSDAQ: true } });
    expect(out.map((m) => m.market)).toEqual(["KOSDAQ"]);
  });
});

describe("formatMoverLine", () => {
  it("종목명 / 현재가 / 등락 / 등락률", () => {
    expect(formatMoverLine(day2[0])).toBe("삼성전자 71,900 +1,500 +2.13%");
    expect(formatMoverLine(day2[1])).toBe("SK하이닉스 180,000 -9,000 -4.76%");
  });
});

describe("buildMoversMessage", () => {
  it("코스피·코스닥 나눠서 요약", () => {
    const msg = buildMoversMessage("20261127", selectMovers([day1, day2], DEFAULT_MOVERS_PREFS), 2);
    expect(msg).toContain("[11/27 국장 2일 연속 상승·하락]");
    expect(msg).toContain("■ 코스피 ▲1 ▼1");
    expect(msg).toContain("■ 코스닥 ▲0 ▼1");
    expect(msg).toContain("삼성전자 71,900 +1,500 +2.13%");
    expect(msg.length).toBeLessThanOrEqual(200);
  });

  it("종목이 많으면 200자 안에서 자르고 '외 N종목' 표시", () => {
    const a = Array.from({ length: 60 }, (_, i) => row("KOSDAQ", String(100000 + i), `테스트종목${i}`, 10000, 100, 1));
    const b = Array.from({ length: 60 }, (_, i) => row("KOSDAQ", String(100000 + i), `테스트종목${i}`, 10500, 500, 5 + i / 10));
    const msg = buildMoversMessage("20261127", selectMovers([a, b], DEFAULT_MOVERS_PREFS), 2);
    expect(msg.length).toBeLessThanOrEqual(200);
    expect(msg).toMatch(/외 \d+종목 · 전체 보기$/);
  });

  it("한 시장이 많아도 두 시장 모두 종목이 들어간다", () => {
    const mk = (market: "KOSPI" | "KOSDAQ", base: number, n: number, pct: number) =>
      Array.from({ length: n }, (_, i) => row(market, String(base + i), `${market}종목${i}`, 10000, 300, pct + i / 10));
    const a = [...mk("KOSPI", 100000, 40, 1), ...mk("KOSDAQ", 300000, 40, 1)];
    const b = [...mk("KOSPI", 100000, 40, 3), ...mk("KOSDAQ", 300000, 40, 3)];
    const msg = buildMoversMessage("20261127", selectMovers([a, b], DEFAULT_MOVERS_PREFS), 2);
    expect(msg.length).toBeLessThanOrEqual(200);
    expect(msg).toMatch(/KOSPI종목/);
    expect(msg).toMatch(/KOSDAQ종목/);
  });

  it("해당 종목이 없으면 안내 문구", () => {
    const msg = buildMoversMessage("20261127", selectMovers([[day1[2]], [day2[2]]], DEFAULT_MOVERS_PREFS), 2);
    expect(msg).toContain("조건에 맞는 종목이 없어요");
  });
});
