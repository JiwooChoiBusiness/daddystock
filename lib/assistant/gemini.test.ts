import { describe, expect, it } from "vitest";
import { __test, fixDateHeader, timeoutText } from "./gemini";

describe("Gemini 모델 자동 선택", () => {
  it("정식 Flash·Flash-Lite만 고르고 미리보기·특수 모델은 뺀다", () => {
    expect(__test.rankModel("gemini-3.5-flash")).toEqual([3.5, 0]);
    expect(__test.rankModel("gemini-3.1-flash-lite")).toEqual([3.1, 1]);
    expect(__test.rankModel("gemini-2.0-flash")).toEqual([2, 0]);
    expect(__test.rankModel("gemini-3.1-flash-lite-preview")).toBeNull();
    expect(__test.rankModel("gemini-2.5-flash-image")).toBeNull();
    expect(__test.rankModel("gemini-2.5-pro")).toBeNull();
  });
});

describe("스트림 조각 합치기", () => {
  it("같은 종류 글자는 이어 붙이고, 생각/답/도구 호출은 나누며 서명은 보존", () => {
    const parts: Record<string, unknown>[] = [];
    __test.mergeParts(parts, [{ text: "생각1", thought: true }]);
    __test.mergeParts(parts, [{ text: "·계속", thought: true, thoughtSignature: "sig" }]);
    __test.mergeParts(parts, [{ functionCall: { name: "get_stock", args: { query: "삼성" } } }]);
    __test.mergeParts(parts, [{ text: "12월 " }]);
    __test.mergeParts(parts, [{ text: "4일 마감" }]);
    expect(parts).toEqual([
      { text: "생각1·계속", thought: true, thoughtSignature: "sig" },
      { functionCall: { name: "get_stock", args: { query: "삼성" } } },
      { text: "12월 4일 마감" },
    ]);
  });
});

describe("답 다듬기 (2026-12-11 기록)", () => {
  it("첫머리 기준일이 조회 기준일과 다르면 바로잡음 (지시문 예시 '12월 4일'을 베낀 경우)", () => {
    expect(fixDateHeader("12월 4일 마감 기준\n\n이렇게 찾았어요: …", ["20261211"])).toBe("12월 11일 마감 기준\n\n이렇게 찾았어요: …");
    expect(fixDateHeader("12월 11일 마감 기준이에요.", ["20261211"])).toBe("12월 11일 마감 기준이에요.");
    expect(fixDateHeader("12월 10일 마감 기준, 외국인이…", ["20261211", "20261210"])).toBe("12월 10일 마감 기준, 외국인이…"); // 수급 기준일
    expect(fixDateHeader("12월 4일 마감 기준", [])).toBe("12월 4일 마감 기준");
    expect(fixDateHeader("기간 11월 27일~12월 11일 수익률", ["20261211"])).toBe("기간 11월 27일~12월 11일 수익률");
  });
  it("요약 전에 시간이 다 됐는데 목록이 비었으면 '아래 목록' 대신 없다고", () => {
    expect(timeoutText({ title: "가격 정확히 3일 연속 하락 + 오늘 상승 (0종목)", items: [] })).toBe(
      "조건에 맞는 종목이 없었어요 (가격 정확히 3일 연속 하락 + 오늘 상승). 조건을 조금 넓혀서 다시 물어봐 주세요. (AI 서버가 늦어 자세한 설명은 못 붙였어요)"
    );
    expect(timeoutText({ title: "x (1종목)", items: [{ code: "005930", name: "삼성전자", market: "KOSPI", sub: "" } as never] })).toContain("아래 목록");
  });
});
