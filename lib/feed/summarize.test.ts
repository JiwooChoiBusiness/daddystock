import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/report/llm", () => ({ generateCalls: vi.fn() }));
import { meaningfulReason, toHaeyo } from "./summarize";

describe("영상 요약 정리", () => {
  it("내용 없는 이유는 버림 (이름 나열·해시태그로만 나온 종목)", () => {
    for (const r of ["종목 상담 진행", "종목상담", "마감브리핑 해시태그 언급", "이번 주 주목할 종목으로 언급", "언급", "분석", "", undefined, "호재"]) expect(meaningfulReason(r)).toBe(false);
    for (const r of ["HBM 공급 계약 기대", "양자 AI 보안 수요로 상한가 근접", "HBM4E 호재에도 외국인 1조 매도 이유 분석", "기술이전 기대에 22% 상승"]) expect(meaningfulReason(r)).toBe(true);
  });
  it("합쇼체 → 해요체", () => {
    expect(toHaeyo("흐름을 짚어봅니다. 반등이 기대됩니다")).toBe("흐름을 짚어봐요. 반등이 기대돼요");
  });
});
