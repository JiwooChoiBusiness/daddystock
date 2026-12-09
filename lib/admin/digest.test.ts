import { describe, expect, it } from "vitest";
import { prevMonth } from "./digest";

describe("월간 보관본", () => {
  it("지난달은 한국 시간 기준 (1월이면 작년 12월)", () => {
    expect(prevMonth(Date.parse("2027-01-01T00:30:00+09:00"))).toBe("202612");
    expect(prevMonth(Date.parse("2026-12-31T23:59:00+09:00"))).toBe("202611");
    expect(prevMonth(Date.parse("2026-12-31T15:30:00Z"))).toBe("202612"); // 한국은 이미 1월 1일
  });
});
