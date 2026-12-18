import { describe, expect, it } from "vitest";
import type { ChartResponse } from "@/lib/types";
import type { KrxSnapshot } from "./snapshot";
import { applyKrxOverlay, attachKrxValues } from "./chartOverlay";

// 야후 KRX 일봉: 00:00 UTC(= 09:00 KST) 시각, gmtoffset 32400
const t = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const chart = (): ChartResponse => ({
  meta: { symbol: "004270.KS", name: "남성", currency: "KRW", exchange: "KSE", gmtoffset: 32400, regularMarketPrice: 2885, regularMarketTime: t("2026-11-27") + 6.5 * 3600 },
  candles: [
    { time: t("2026-11-26"), open: 3030, high: 3050, low: 2880, close: 2890, volume: 100 },
    { time: t("2026-11-27"), open: 2830, high: 2900, low: 2820, close: 2885, volume: 100 },
  ],
});
const snap = (basDd: string, open: number, close: number): KrxSnapshot => ({
  basDd,
  savedAt: 0,
  rows: [{ market: "KOSPI", code: "004270", name: "남성", open, high: Math.max(open, close), low: Math.min(open, close), close, change: 0, changePct: 0, sector: "", volume: 999 }],
});

describe("applyKrxOverlay", () => {
  it("야후에 없는 최신 KRX 마감 봉을 붙이고 현재가를 맞춘다", () => {
    const out = applyKrxOverlay(chart(), "004270.KS", [snap("20261127", 2830, 2885), snap("20261130", 2960, 3235)]);
    expect(out.candles).toHaveLength(3);
    const last = out.candles[2];
    expect(last.time).toBe(t("2026-11-30")); // 주말 건너 3일 뒤
    expect([last.open, last.close, last.volume]).toEqual([2960, 3235, 999]);
    expect(out.meta.regularMarketPrice).toBe(3235);
  });

  it("같은 날 봉은 KRX 값으로 덮어쓴다", () => {
    const out = applyKrxOverlay(chart(), "004270.KS", [snap("20261127", 2840, 2890)]);
    expect(out.candles).toHaveLength(2);
    expect(out.candles[1].close).toBe(2890);
  });

  it("야후가 더 최신이면(장중 등) 현재가는 야후 유지", () => {
    const c = chart();
    c.candles.push({ time: t("2026-12-01"), open: 3000, high: 3100, low: 2990, close: 3050, volume: 5 });
    c.meta.regularMarketPrice = 3050;
    const out = applyKrxOverlay(c, "004270.KS", [snap("20261130", 2960, 3235)]);
    expect(out.meta.regularMarketPrice).toBe(3050);
    expect(out.candles).toHaveLength(3);
  });

  it("국내 종목이 아니면 그대로", () => {
    const c = chart();
    expect(applyKrxOverlay(c, "AAPL", [snap("20261130", 1, 2)])).toBe(c);
  });
});

describe("attachKrxValues (차트 정보 상자의 거래대금·시가총액)", () => {
  it("KRX 자료가 있는 날 봉에 거래대금·시가총액, 최신 시가총액÷종가로 상장주식수", () => {
    const s1 = snap("20261126", 3030, 2890);
    s1.rows[0] = { ...s1.rows[0], tradeValue: 5e9 };
    const s2 = snap("20261127", 2830, 2885);
    s2.rows[0] = { ...s2.rows[0], tradeValue: 7e9, mktcap: 2885 * 1_000_000 };
    const out = attachKrxValues(chart(), "004270.KS", [s2, s1]);
    expect(out.candles[0]).toMatchObject({ tradeValue: 5e9 });
    expect(out.candles[0].mktcap).toBeUndefined(); // 그날 시가총액 자료 없음 → 화면에서 '약'
    expect(out.candles[1]).toMatchObject({ tradeValue: 7e9, mktcap: 2885e6 });
    expect(out.meta.shares).toBe(1_000_000);
    expect(attachKrxValues(chart(), "AAPL", [s2])).toEqual(chart()); // 해외 종목은 그대로
  });
});
