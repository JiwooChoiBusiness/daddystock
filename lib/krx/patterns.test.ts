import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "./openapi";
import { selectReversals } from "./patterns";

// 종가선 기준: 판정은 전일 종가 대비 등락률, ③ 종가는 ①의 종가와 비교
const row = (code: string, name: string, open: number, close: number, changePct: number, market: "KOSPI" | "KOSDAQ" = "KOSPI"): KrxDailyRow => ({
  market,
  code,
  name,
  open,
  high: Math.max(open, close),
  low: Math.min(open, close),
  close,
  change: 0,
  changePct,
  sector: "",
});
const day = (basDd: string, rows: KrxDailyRow[]) => ({ basDd, rows });

describe("selectReversals (종가선: 큰 하락 → 작은 하락 → ①의 종가 위 상승 마감)", () => {
  const d1 = day("20261125", [
    row("A00001", "정상", 9950, 9100, -9), // 전일 10,000 → -9%
    row("A00002", "갭하락반등", 9950, 9100, -9),
    row("A00003", "첫날작음", 10000, 9700, -3),
    row("A00004", "둘째큼", 9950, 9100, -9),
    row("A00005", "시가미달", 9950, 9100, -9),
    row("A00006", "가나스팩1호", 9950, 9100, -9),
    row("A00007", "거래정지", 9950, 9100, -9),
    row("A00008", "코닥정상", 5000, 4600, -8, "KOSDAQ"),
  ]);
  const d2 = day("20261126", [
    row("A00001", "정상", 9100, 8830, -3),
    row("A00002", "갭하락반등", 8700, 8830, -3), // 시가<종가 (봉은 양봉)지만 전일 대비 -3% → 하락일로 인정
    row("A00003", "첫날작음", 9700, 9600, -1),
    row("A00004", "둘째큼", 9100, 8100, -11), // 하락폭이 1일째보다 큼
    row("A00005", "시가미달", 9100, 8830, -3),
    row("A00006", "가나스팩1호", 9100, 8830, -3),
    row("A00007", "거래정지", 0, 8830, -3),
    row("A00008", "코닥정상", 4600, 4550, -1, "KOSDAQ"),
  ]);
  const d3 = day("20261127", [
    row("A00001", "정상", 8900, 10000, 13.3), // 10,000 > 1일째 시가 9,950
    row("A00002", "갭하락반등", 8900, 10000, 13.3),
    row("A00003", "첫날작음", 9600, 10100, 5.2),
    row("A00004", "둘째큼", 8200, 10000, 23.5),
    row("A00005", "시가미달", 8800, 8820, 0.1), // 상승했지만 8,820 < ①종가 9,100
    row("A00006", "가나스팩1호", 8900, 10000, 13.3),
    row("A00007", "거래정지", 8900, 10000, 13.3),
    row("A00008", "코닥정상", 4560, 5100, 12.1, "KOSDAQ"),
  ]);

  it("조건을 모두 만족하는 종목만 (갭 하락 후 장중 반등한 2일째도 하락일로 인정)", () => {
    const [kospi, kosdaq] = selectReversals([d1, d2, d3]);
    expect(kospi.rows.map((r) => r.name).sort()).toEqual(["갭하락반등", "정상"].sort());
    expect(kosdaq.rows.map((r) => r.name)).toEqual(["코닥정상"]);
  });

  it("3일 등락률과 ①종가 대비 반등률", () => {
    const [kospi] = selectReversals([d1, d2, d3]);
    const r = kospi.rows.find((x) => x.name === "정상")!;
    expect(r.candles.map((c) => c.changePct)).toEqual([-9, -3, 13.3]);
    expect(r.recoverPct).toBeCloseTo(((10000 - 9100) / 9100) * 100, 6);
    expect(r.prevClose).toBeCloseTo(10000, 6); // 9,100 / (1 − 9%)
  });

  it("큰 하락 기준을 낮추면 더 많이 잡힌다", () => {
    const [kospi] = selectReversals([d1, d2, d3], 3);
    expect(kospi.rows.map((r) => r.name)).toContain("첫날작음");
  });

  it("3일치 미만이거나 시가 없는 예전 데이터면 빈 결과", () => {
    expect(selectReversals([d2, d3])).toEqual([]);
    const legacy = (d: typeof d1) => day(d.basDd, d.rows.map((r) => ({ ...r, open: undefined })));
    const out = selectReversals([legacy(d1), legacy(d2), legacy(d3)]);
    expect(out.every((m) => m.rows.length === 0)).toBe(true);
  });
});
