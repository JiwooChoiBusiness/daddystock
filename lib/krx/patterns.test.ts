import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "./openapi";
import { selectReversals } from "./patterns";

const row = (code: string, name: string, open: number, close: number, market: "KOSPI" | "KOSDAQ" = "KOSPI"): KrxDailyRow => ({
  market,
  code,
  name,
  open,
  high: Math.max(open, close),
  low: Math.min(open, close),
  close,
  change: 0,
  changePct: 0,
  sector: "",
});
const day = (basDd: string, rows: KrxDailyRow[]) => ({ basDd, rows });

describe("selectReversals (큰 음봉 → 작은 음봉 → 첫 음봉 시가 위 양봉)", () => {
  const d1 = day("20261125", [
    row("A00001", "정상", 10000, 9400), // -6%
    row("A00002", "첫날작음", 10000, 9700), // -3% (5% 기준 미달)
    row("A00003", "둘째큼", 10000, 9400),
    row("A00004", "시가미달", 10000, 9400),
    row("A00005", "둘째양봉", 10000, 9400),
    row("A00006", "가나스팩1호", 10000, 9400),
    row("A00007", "거래정지", 10000, 9400),
    row("A00008", "코닥정상", 5000, 4700, "KOSDAQ"), // -6%
  ]);
  const d2 = day("20261126", [
    row("A00001", "정상", 9400, 9200), // 몸통 200 < 600
    row("A00002", "첫날작음", 9700, 9600),
    row("A00003", "둘째큼", 9400, 8700), // 몸통 700 > 600
    row("A00004", "시가미달", 9400, 9200),
    row("A00005", "둘째양봉", 9400, 9500),
    row("A00006", "가나스팩1호", 9400, 9200),
    row("A00007", "거래정지", 0, 9400),
    row("A00008", "코닥정상", 4700, 4650, "KOSDAQ"),
  ]);
  const d3 = day("20261127", [
    { ...row("A00001", "정상", 9300, 10050), changePct: 9.2 }, // 10,050 > 10,000
    row("A00002", "첫날작음", 9600, 10100),
    row("A00003", "둘째큼", 8800, 10100),
    row("A00004", "시가미달", 9300, 9900), // 9,900 < 10,000
    row("A00005", "둘째양봉", 9500, 10100),
    row("A00006", "가나스팩1호", 9300, 10050),
    row("A00007", "거래정지", 9300, 10050),
    { ...row("A00008", "코닥정상", 4650, 5100, "KOSDAQ"), changePct: 9.7 },
  ]);

  it("조건을 모두 만족하는 종목만", () => {
    const [kospi, kosdaq] = selectReversals([d1, d2, d3]);
    expect(kospi.rows.map((r) => r.name)).toEqual(["정상"]);
    expect(kosdaq.rows.map((r) => r.name)).toEqual(["코닥정상"]);
  });

  it("3봉 정보와 첫날 시가 대비 반등률", () => {
    const [kospi] = selectReversals([d1, d2, d3]);
    const r = kospi.rows[0];
    expect(r.candles.map((c) => c.basDd)).toEqual(["20261125", "20261126", "20261127"]);
    expect(r.candles[0].bodyPct).toBeCloseTo(-6, 6);
    expect(r.recoverPct).toBeCloseTo(0.5, 6);
  });

  it("큰 음봉 기준을 낮추면 더 많이 잡힌다", () => {
    const [kospi] = selectReversals([d1, d2, d3], 3);
    expect(kospi.rows.map((r) => r.name).sort()).toEqual(["정상", "첫날작음"].sort());
  });

  it("3일치 미만이거나 시가 없는 예전 데이터면 빈 결과", () => {
    expect(selectReversals([d2, d3])).toEqual([]);
    const legacy = (d: typeof d1) => day(d.basDd, d.rows.map((r) => ({ ...r, open: undefined })));
    const out = selectReversals([legacy(d1), legacy(d2), legacy(d3)]);
    expect(out.every((m) => m.rows.length === 0)).toBe(true);
  });
});
