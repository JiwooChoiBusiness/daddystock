import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { POST as startTrial } from "@/app/api/auth/guest/route";
import { GET as adminMl } from "@/app/api/admin/ml/route";
import { putText } from "@/lib/server/objectStore";
import { currentAccount, currentViewer } from "./current";
import { guestBlocked, GUEST_SEC, isGuestId, isGuestKey } from "./guest";
import { createGuestToken, createSessionToken, GUEST_COOKIE, SESSION_COOKIE, verifyGuestToken, verifySessionToken } from "./session";

const ID = "g_0123456789abcdef";
const SITE = "https://example.test";
const ask = (path: string, cookies: Record<string, string> = {}, method = "GET") =>
  new NextRequest(SITE + path, { method, headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ") } });
const guest = (at = Date.now()) => ({ [GUEST_COOKIE]: createGuestToken(ID, at)! });

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "test-secret-for-signing");
  vi.stubEnv("AUTH_ENFORCE", "1");
  for (const k of ["KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]) vi.stubEnv(k, "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("3분 체험 표", () => {
  it("3분 동안만 통하고, 고치거나 로그인 표로 쓸 수 없다", () => {
    const now = Date.UTC(2026, 11, 25);
    const t = createGuestToken(ID, now)!;
    expect(verifyGuestToken(t, now + (GUEST_SEC - 1) * 1000)?.g).toBe(ID);
    expect(verifyGuestToken(t, now + GUEST_SEC * 1000)).toBeNull();
    expect(verifySessionToken(t, now)).toBeNull();
    expect(verifyGuestToken(createSessionToken("u_abc", 1, now)!, now)).toBeNull();
    const longer = `${Buffer.from(JSON.stringify({ g: ID, e: 9e9 })).toString("base64url")}.${t.split(".")[1]}`;
    expect(verifyGuestToken(longer, now)).toBeNull();
    expect(verifyGuestToken(createGuestToken("u_abc", now)!, now)).toBeNull(); // 가족 계정 번호로는 못 만듦
  });

  it("계정이 아니다 — 자기 자료 화면만 게스트로 알아보고, 계정·관리자 확인은 통과 못 함", async () => {
    expect(await currentViewer(ask("/", guest()))).toMatchObject({ id: ID, name: "게스트", role: "user" });
    expect(await currentAccount(ask("/", guest()))).toBeNull();
    expect(await currentAccount(ask("/", { [SESSION_COOKIE]: createGuestToken(ID)! }))).toBeNull();
    expect((await adminMl(ask("/api/admin/ml", guest()))).status).toBeGreaterThanOrEqual(401);
  });
});

describe("체험 중 열리는 곳", () => {
  const status = (path: string, method = "GET", c: Record<string, string> = guest()) => proxy(ask(path, c, method));

  it("관리자 말고 모든 메뉴와 데이터가 열린다", () => {
    for (const p of ["/", "/movers", "/search", "/stock/005930.KS", "/feed", "/lab", "/lab/s1", "/paper", "/reports", "/settings", "/more", "/api/movers", "/api/chart", "/api/feed", "/api/lab", "/api/paper", "/api/report", "/api/alerts"]) {
      expect(status(p).headers.get("x-middleware-next"), p).toBe("1");
    }
    expect(status("/api/assistant", "POST").headers.get("x-middleware-next")).toBe("1");
  });

  it("관리자 화면·카카오 연결·남에게 가는 요청은 막힌다", () => {
    expect(status("/admin").headers.get("location")).toBe(`${SITE}/`);
    for (const [m, p] of [["GET", "/api/admin/storage"], ["GET", "/api/kakao/login"], ["DELETE", "/api/kakao/me"], ["POST", "/api/alerts"], ["POST", "/api/feed/requests"]]) {
      expect(status(p, m).status, p).toBe(403);
    }
    expect(guestBlocked("GET", "/api/feed/requests")).toBeNull();
    expect(guestBlocked("GET", "/administer")).toBeNull();
  });

  it("끝나면 로그인 화면으로 보내고 왜인지 알려 준다. 처음 온 사람에겐 그 말이 없다", () => {
    const old = guest(Date.now() - (GUEST_SEC + 5) * 1000);
    expect(status("/movers", "GET", old).headers.get("location")).toContain("error=guest-end");
    expect(status("/api/movers", "GET", old).status).toBe(401);
    expect(status("/movers", "GET", {}).headers.get("location")).not.toContain("guest-end");
  });
});

describe("체험 시작", () => {
  it("새로 시작하면 표를 주고, 체험 중에 또 누르면 시간을 늘려 주지 않는다", async () => {
    const res = await startTrial(ask("/api/auth/guest", {}, "POST"));
    expect(await res.json()).toMatchObject({ ok: true, fresh: true, ms: GUEST_SEC * 1000 });
    expect(isGuestId(verifyGuestToken(res.cookies.get(GUEST_COOKIE)?.value)!.g)).toBe(true);
    const again = await startTrial(ask("/api/auth/guest", guest(Date.now() - 60_000), "POST"));
    const b = (await again.json()) as { fresh: boolean; ms: number };
    expect(b.fresh).toBe(false);
    expect(b.ms).toBeLessThanOrEqual((GUEST_SEC - 60) * 1000);
    expect(again.cookies.get(GUEST_COOKIE)).toBeUndefined();
  });
});

describe("게스트 자료는 잠깐만", () => {
  it("게스트 키만 가려낸다", () => {
    for (const k of [`paper/${ID}.json`, `lab/${ID}/s/s1.json`, `report-ver/${ID}/r1/1.json`, `feed/prefs/${ID}.json`, `price-alerts/${ID}.json`]) expect(isGuestKey(k), k).toBe(true);
    for (const k of ["paper/u_abcdefghijkl.json", "krx-daily/20261224.json", "users/u_g_0123456789ab.json", "lab/u_x/s/g_1.json"]) expect(isGuestKey(k), k).toBe(false);
  });

  it("저절로 지워지게 저장하고, 모든 계정을 도는 목록에는 안 올린다", async () => {
    vi.stubEnv("KV_REST_API_URL", "https://store.test");
    vi.stubEnv("KV_REST_API_TOKEN", "t");
    const sent: string[][][] = [];
    vi.stubGlobal("fetch", async (_: string, init: { body: string }) => {
      const cmds = JSON.parse(init.body) as string[][];
      sent.push(cmds);
      return Response.json(cmds.map(() => ({ result: "OK" })));
    });
    await putText(`paper/${ID}.json`, "{}");
    await putText("paper/u_abcdefghijkl.json", "{}");
    expect(sent[0]).toHaveLength(1);
    expect(sent[0][0].slice(3)).toEqual(["EX", 1800]);
    expect(sent[1].map((c) => c[0])).toEqual(["SET", "SADD", "SET"]);
  });
});
