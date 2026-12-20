// 빠른 검색 모델 순서 (2026-12-20 아버지 기록: 1·2순위 모델을 15초씩 기다린 뒤 3순위가 답 — 평균 24초)
import { describe, expect, it } from "vitest";
import type { Trace } from "./trace";
import { deferModel, quickModels, QUICK_PAUSE_MS, recoveredModel } from "./generation";

describe("quickModels", () => {
  const chain = ["m-a", "m-b", "m-lite"];
  it("최근 실패한 모델은 빼지 않고 맨 뒤로, 기록에 남김", () => {
    const trace = {} as Trace;
    expect(quickModels(chain, trace)).toEqual(chain);
    deferModel("m-a", QUICK_PAUSE_MS);
    deferModel("m-b", QUICK_PAUSE_MS);
    expect(quickModels(chain, trace)).toEqual(["m-lite", "m-a", "m-b"]);
    expect(trace.deferredModels).toEqual(["m-a", "m-b"]);
  });
  it("성공하면 다시 앞으로, 전부 쉬면 원래 순서", () => {
    recoveredModel("m-a");
    expect(quickModels(chain, {} as Trace)).toEqual(["m-a", "m-lite", "m-b"]);
    deferModel("m-a", QUICK_PAUSE_MS);
    deferModel("m-lite", QUICK_PAUSE_MS);
    expect(quickModels(chain, {} as Trace)).toEqual(chain);
    for (const m of chain) recoveredModel(m);
  });
});
