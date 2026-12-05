import { describe, expect, it } from "vitest";
import { __test } from "./gemini";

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
