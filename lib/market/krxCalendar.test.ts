import { describe, expect, it } from "vitest";
import { kstDateString, krxTradingDay, previousKrxTradingDay, previousKrxTradingDays } from "./krxCalendar";

describe("previousKrxTradingDay", () => {
  const at = (date: string) => new Date(`${date}T08:10:00+09:00`);
  it("월요일 아침 → 직전 금요일", () => {
    expect(previousKrxTradingDay(at("2026-11-30"))).toBe("2026-11-27");
  });
  it("휴장일을 건너뜀 (12/31·1/1 휴장 → 2027-01-04 아침엔 12/30)", () => {
    expect(previousKrxTradingDay(at("2027-01-04"))).toBe("2026-12-30");
  });
  it("설 연휴 다음 날", () => {
    expect(previousKrxTradingDay(at("2027-02-10"))).toBe("2027-02-05");
  });
  it("여러 개장일을 오래된 순으로", () => {
    expect(previousKrxTradingDays(3, at("2027-01-04"))).toEqual(["2026-12-28", "2026-12-29", "2026-12-30"]);
  });
});

// KST 07:00 = 전날 22:00 UTC
const kst7am = (date: string) => new Date(new Date(`${date}T07:00:00+09:00`).getTime());

describe("krxTradingDay", () => {
  it("평일은 개장", () => {
    expect(krxTradingDay(kst7am("2026-11-30"))).toMatchObject({ open: true, date: "2026-11-30" });
  });
  it("주말은 휴장", () => {
    expect(krxTradingDay(kst7am("2026-11-28"))).toMatchObject({ open: false, reason: "weekend" });
  });
  it("공휴일·연말 휴장", () => {
    expect(krxTradingDay(kst7am("2026-12-25"))).toMatchObject({ open: false, reason: "holiday" });
    expect(krxTradingDay(kst7am("2026-12-31"))).toMatchObject({ open: false, reason: "holiday" });
    expect(krxTradingDay(kst7am("2027-02-09"))).toMatchObject({ open: false, reason: "holiday" });
  });
  it("UTC 기준 전날 22시여도 KST 날짜로 판정", () => {
    // 2026-12-24 22:00 UTC = 2026-12-25 07:00 KST (성탄절)
    expect(kstDateString(new Date("2026-12-24T22:00:00Z"))).toBe("2026-12-25");
    expect(krxTradingDay(new Date("2026-12-24T22:00:00Z")).open).toBe(false);
  });
  it("목록 범위 밖 해는 stale 표시", () => {
    expect(krxTradingDay(kst7am("2028-03-02"))).toMatchObject({ open: true, calendarStale: true });
  });
});
