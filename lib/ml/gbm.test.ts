import { describe, expect, it } from "vitest";
import model from "./model.json";
import { contributions, rawScore, type FlatTree } from "./gbm";

const trees = (model as unknown as { trees: FlatTree[]; features: string[] }).trees;
const n = (model as unknown as { features: string[] }).features.length;

describe("피처별 기여", () => {
  it("기여 합 + 시작값 = 원점수 (여러 입력)", () => {
    for (let k = 0; k < 20; k++) {
      const x = Array.from({ length: n }, (_, i) => (k % 5 === 0 && i % 7 === 0 ? null : Math.sin(k * 13 + i) * (i % 3 === 0 ? 0.1 : 1)));
      const { base, c } = contributions(trees, x, n);
      expect(base + c.reduce((a, b) => a + b, 0)).toBeCloseTo(rawScore(trees, x), 6);
    }
  });
});
