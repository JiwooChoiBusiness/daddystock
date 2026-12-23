// 막힌 AI를 쉬게 하는 기억을 서버끼리 나누기 (2026-12-23)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Trace } from "./trace";

const store = vi.hoisted(() => ({ text: null as string | null, on: true }));
vi.mock("@/lib/server/objectStore", () => ({
  storeEnabled: () => store.on,
  getText: async () => store.text,
  putTextTTL: async (_k: string, v: string) => { store.text = v; },
}));

const chain = ["m-a", "m-b", "m-lite"];
/** 서버(인스턴스) 하나 = 새로 불러온 모듈 하나 */
const server = async () => { vi.resetModules(); return import("./generation"); };

describe("쉬는 모델 나누기", () => {
  beforeEach(() => { store.text = null; store.on = true; vi.useFakeTimers({ now: Date.parse("2026-12-22T14:57:00Z"), toFake: ["Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("한 서버에서 막힌 모델을 다른 서버도 맨 뒤로, 성공하면 다시 앞으로", async () => {
    const a = await server();
    a.pauseQuick("m-a");
    const b = await server();
    expect(b.quickModels(chain, {} as Trace)).toEqual(chain); // 아직 모름
    await b.loadPauses();
    expect(b.quickModels(chain, {} as Trace)).toEqual(["m-b", "m-lite", "m-a"]);
    vi.setSystemTime(Date.now() + 1000);
    b.recoveredModel("m-a");
    await a.loadPauses();
    expect(a.quickModels(chain, {} as Trace)).toEqual(chain);
  });

  it("잇달아 막히면 30분 → 1시간 → 2시간, 같은 질문 안의 두 번은 한 번으로", async () => {
    const a = await server();
    const until = () => (JSON.parse(store.text!)["m-a"].until - Date.now()) / 60_000;
    a.pauseQuick("m-a");
    expect(until()).toBe(30);
    vi.setSystemTime(Date.now() + 20_000);
    a.pauseQuick("m-a");
    expect(until()).toBe(30);
    for (const min of [60, 120, 120]) {
      vi.setSystemTime(Date.now() + 125 * 60_000);
      a.pauseQuick("m-a");
      expect(until()).toBe(min);
    }
  });

  it("저장소가 늦거나 깨진 값이면 그냥 진행", async () => {
    const a = await server();
    store.text = "{깨짐";
    await a.loadPauses();
    store.text = JSON.stringify({ "m-a": { until: "x" }, "m-b": null });
    await a.loadPauses();
    expect(a.quickModels(chain, {} as Trace)).toEqual(chain);
  });

  it("뒤에 다른 모델이 있으면 9초만, 마지막 모델은 15초", async () => {
    const a = await server();
    expect(chain.map((m) => a.quickIdleMs(m, chain))).toEqual([9000, 9000, 15000]);
  });
});
