import { describe, expect, it } from "vitest";
import { kstDay, newLogId, uaSummary } from "./qlog";

describe("질문 기록 도우미", () => {
  it("한국 날짜 기준으로 날짜별 묶음 (자정 넘으면 다음 날)", () => {
    expect(kstDay(Date.UTC(2026, 11, 7, 14, 59))).toBe("20261207"); // 23:59 KST
    expect(kstDay(Date.UTC(2026, 11, 7, 15, 0))).toBe("20261208"); // 00:00 KST
  });
  it("기기 종류는 요약만 (전체 User-Agent 저장 안 함)", () => {
    expect(uaSummary("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit Version/18.0 Mobile Safari/604.1")).toBe("iOS Safari");
    expect(uaSummary("Mozilla/5.0 (Linux; Android 15) AppleWebKit Chrome/131 Mobile Safari KAKAOTALK 10.9")).toBe("Android 카톡 브라우저");
    expect(uaSummary(null)).toBe("");
  });
  it("기록 번호는 피드백 API 형식과 맞음", () => {
    expect(newLogId()).toMatch(/^[a-z0-9]{6,20}$/);
  });
});
