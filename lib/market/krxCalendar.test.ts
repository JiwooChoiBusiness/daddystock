import { describe, expect, it } from "vitest";
import { kstDateString, krxTradingDay } from "./krxCalendar";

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
