// 가격 옆·차트 정보 상자의 거래대금·시가총액 표시 (2026-12-20)
import { describe, expect, it } from "vitest";
import type { Candle } from "@/lib/types";
import { dayValues, dayValueText, eokText } from "./format";

describe("eokText", () => {
  it("만·억·조 단위", () => {
    expect(eokText(32_000_000)).toBe("3,200만");
    expect(eokText(254_507_665)).toBe("2.5억");
    expect(eokText(2_545_076_650)).toBe("25억");
    expect(eokText(348_932_321_000)).toBe("3,489억");
    expect(eokText(1_003_800_000_000_000)).toBe("1,003.8조");
  });
});

describe("dayValues", () => {
  const base: Candle = { time: 0, open: 100, high: 120, low: 90, close: 110, volume: 1000 };
  it("KRX 마감 자료가 있으면 정확한 값", () => {
    const v = dayValues({ ...base, tradeValue: 5e9, mktcap: 3e11 }, 1000);
    expect(v.tradeValue).toEqual({ won: 5e9, approx: false });
    expect(v.mktcap).toEqual({ won: 3e11, approx: false });
    expect(dayValueText(v.tradeValue!)).toBe("50억");
  });
  it("없으면 '약': 거래량 × 평균가, 상장주식수 × 종가", () => {
    const v = dayValues(base, 5_000_000);
    expect(v.tradeValue).toEqual({ won: 1000 * ((120 + 90 + 110) / 3), approx: true });
    expect(v.mktcap).toEqual({ won: 550_000_000, approx: true });
    expect(dayValueText(v.mktcap!)).toBe("약 5.5억");
  });
  it("거래량·상장주식수 모두 없으면 null", () => {
    expect(dayValues({ ...base, volume: 0 })).toEqual({ tradeValue: null, mktcap: null });
  });
});
