// 저장소 읽기 캐시 (2026-12-16 무료 월 전송량 초과로 정지 → 날짜별 큰 자료는 판 표시만 확인하고 바뀐 키만 다시 받음)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearReadCache, deleteKeys, getManyCached, getTextCached, putText, replaceTextIfUnchanged } from "./objectStore";

/** Upstash REST /pipeline 흉내 - 쓰는 명령만 */
function fakeRedis() {
  const kv = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const log: string[][] = [];
  const run = (c: (string | number)[]): unknown => {
    const [cmd, ...a] = c.map(String);
    switch (cmd) {
      case "GET":
        return kv.get(a[0]) ?? null;
      case "MGET":
        return a.map((k) => kv.get(k) ?? null);
      case "SET":
        kv.set(a[0], a[1]);
        return "OK";
      case "SADD":
        (sets.get(a[0]) ?? sets.set(a[0], new Set()).get(a[0])!).add(a[1]);
        return 1;
      case "SREM":
        sets.get(a[0])?.delete(a[1]);
        return 1;
      case "DEL":
        a.forEach((k) => kv.delete(k));
        return a.length;
      case "EVAL": {
        // replaceTextIfUnchanged 스크립트: KEYS = key, idx, ver / ARGV = 이전 값, 새 값, 새 판
        const [, , k, idx, ver, before, next, v] = a;
        if ((kv.get(k) ?? "") !== before) return 0;
        kv.set(k, next);
        (sets.get(idx) ?? sets.set(idx, new Set()).get(idx)!).add(k);
        kv.set(ver, v);
        return 1;
      }
    }
    throw new Error("not faked: " + cmd);
  };
  const fetch = vi.fn(async (_url: string, init: { body: string }) => {
    const cmds = JSON.parse(init.body) as (string | number)[][];
    cmds.forEach((c) => log.push(c.map(String)));
    return new Response(JSON.stringify(cmds.map((c) => ({ result: run(c) }))), { status: 200 });
  });
  return { kv, log, fetch };
}

let r: ReturnType<typeof fakeRedis>;
beforeEach(() => {
  vi.stubEnv("KV_REST_API_URL", "https://fake.upstash");
  vi.stubEnv("KV_REST_API_TOKEN", "t");
  r = fakeRedis();
  vi.stubGlobal("fetch", r.fetch);
  clearReadCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
const gets = () => r.log.filter((c) => c[0] === "GET").map((c) => c[1]);

describe("판 표시로 바뀐 키만 다시 받기", () => {
  it("한 번 받은 값은 판이 그대로면 다시 받지 않음 (판 확인은 MGET 한 번)", async () => {
    await putText("krx-daily/20261215.json", "A");
    await putText("krx-daily/20261216.json", "B");
    r.log.length = 0;
    expect(await getManyCached(["krx-daily/20261215.json", "krx-daily/20261216.json", "krx-daily/20261217.json"])).toEqual(["A", "B", null]);
    expect(gets()).toEqual(["krx-daily/20261215.json", "krx-daily/20261216.json", "krx-daily/20261217.json"]);
    r.log.length = 0;
    expect(await getManyCached(["krx-daily/20261215.json", "krx-daily/20261216.json"])).toEqual(["A", "B"]);
    expect(gets()).toEqual([]);
    expect(r.log).toEqual([["MGET", "ver:krx-daily/20261215.json", "ver:krx-daily/20261216.json"]]);
  });

  it("다른 서버가 고쳐 쓰면(판이 바뀌면) 그 키만 다시 받음", async () => {
    await putText("ml-scores/20261215.json", "old");
    await putText("ml-scores/20261216.json", "same");
    await getManyCached(["ml-scores/20261215.json", "ml-scores/20261216.json"]);
    // 다른 인스턴스의 쓰기 흉내: 이 프로세스 캐시는 모른 채 저장소만 바뀜
    r.kv.set("ml-scores/20261215.json", "new");
    r.kv.set("ver:ml-scores/20261215.json", "other");
    r.log.length = 0;
    expect(await getManyCached(["ml-scores/20261215.json", "ml-scores/20261216.json"])).toEqual(["new", "same"]);
    expect(gets()).toEqual(["ml-scores/20261215.json"]);
  });

  it("고쳐 쓰기(replaceTextIfUnchanged)와 지우기도 판을 바꿔 바로 반영", async () => {
    await putText("ml-scores/20261216.json", "v1");
    expect(await getTextCached("ml-scores/20261216.json")).toBe("v1");
    expect(await replaceTextIfUnchanged("ml-scores/20261216.json", "v1", "v2")).toBe(true);
    expect(r.kv.get("ver:ml-scores/20261216.json")).toBeTruthy();
    expect(await getTextCached("ml-scores/20261216.json")).toBe("v2");
    await deleteKeys(["ml-scores/20261216.json"]);
    expect(r.kv.has("ver:ml-scores/20261216.json")).toBe(false);
    expect(await getTextCached("ml-scores/20261216.json")).toBeNull();
  });

  it("판 표시가 없던 예전 값은 30분까지만 캐시를 믿음", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-16T12:00:00Z"));
    r.kv.set("krx-daily/20261201.json", "legacy"); // 이 기능 전에 저장된 값 (판 표시 없음)
    expect(await getTextCached("krx-daily/20261201.json")).toBe("legacy");
    r.log.length = 0;
    vi.setSystemTime(new Date("2026-12-16T12:29:00Z"));
    await getTextCached("krx-daily/20261201.json");
    expect(gets()).toEqual([]);
    vi.setSystemTime(new Date("2026-12-16T12:31:00Z"));
    await getTextCached("krx-daily/20261201.json");
    expect(gets()).toEqual(["krx-daily/20261201.json"]);
  });
});
