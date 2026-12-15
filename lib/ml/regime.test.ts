import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadDays, ML } from "./localData";
import type { DaySnapshot } from "./features";
import { marketRegime, validRegime, type MarketRegime } from "./regime";
import { tradingWindow } from "./trading";

function history(): DaySnapshot[] {
  return tradingWindow("20261120", 121, true).map(basDd => ({
    basDd,
    rows: (["KOSPI", "KOSDAQ"] as const).map(market => ({
      code: market, market, name: market, open: 100, close: 100, volume: 1000,
      change: 0, changePct: 0, sector: "", tradeValue: 1e8,
    })),
  }));
}

describe("예측일 시장", () => {
  it("직전 100개 기준에서 오늘을 빼고 3% 경계는 횡보로 둔다", () => {
    const days = history();
    expect(marketRegime(days)).toMatchObject({ trend: "flat", highVol: false });
    days[120].rows[0].changePct = 6;
    expect(marketRegime(days)).toMatchObject({ trend: "flat", highVol: true, cutoff: 0 });
    days[120].rows[0].changePct = -6.1;
    const market = marketRegime(days)!;
    expect(market.trend).toBe("down");
    expect(validRegime(market)).toBe(true);
    expect(validRegime({ ...market, trend: "up" })).toBe(false);
    expect(validRegime({ ...market, vol20: NaN })).toBe(false);
  });

  it("당일 거래대금으로 종목을 골라내지 않고 정지 종목은 제외한다", () => {
    const days = history();
    const a = days[119].rows[0];
    days[119].rows.push({ ...a, code: "A" }, { ...a, code: "B", tradeValue: 1 }, { ...a, code: "C" });
    days[120].rows.push({ ...a, code: "A", changePct: 200, tradeValue: 1 },
      { ...a, code: "B", changePct: -20 }, { ...a, code: "C", volume: 0, changePct: -30 });
    expect(marketRegime(days)?.return20).toBeCloseTo(0.10, 12);
  });

  it("시세·시장 누락 및 중복이면 분류를 보류한다", () => {
    const days = history();
    expect(marketRegime(days.slice(1))).toBeUndefined();
    days[0].basDd = days[1].basDd;
    expect(marketRegime(days)).toBeUndefined();
    const incomplete = history();
    incomplete[2].rows.pop();
    expect(marketRegime(incomplete)).toBeUndefined();
    const duplicate = history();
    duplicate[3].rows.push(duplicate[3].rows[0]);
    expect(marketRegime(duplicate)).toBeUndefined();
  });
});

const parity = path.join(ML, "regime_replay/market.json");
it.skipIf(!existsSync(parity))("14차 전체 신호일의 연구 코드와 원본 시세 121일 계산이 일치한다", () => {
  const reference = JSON.parse(readFileSync(parity, "utf8")) as Record<string, Omit<MarketRegime, "version">>;
  const dates = Object.keys(reference).sort();
  const inputs = loadDays(dates.at(-1)!, dates.length + 130);
  expect(dates).toHaveLength(181);
  for (const dd of dates) {
    const idx = inputs.findIndex(d => d.basDd === dd);
    const result = marketRegime(inputs.slice(idx - 120, idx + 1));
    const ref = reference[dd];
    expect(result, dd).toMatchObject({ trend: ref.trend, highVol: ref.highVol });
    for (const k of ["return20", "vol20", "cutoff"] as const) expect(result![k], dd).toBeCloseTo(ref[k], 11);
  }
}, 120000);
