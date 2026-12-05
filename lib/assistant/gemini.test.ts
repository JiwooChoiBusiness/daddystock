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
