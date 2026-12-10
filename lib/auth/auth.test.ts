import { beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword, normalizeLoginId, passwordProblem, verifyPassword } from "./password";
import { createReauthToken, createSessionToken, needsRenewal, verifyReauthToken, verifySessionToken } from "./session";
import { isPublicPath } from "./paths";
import { safeNext } from "./current";

beforeAll(() => {
  vi.stubEnv("CRON_SECRET", "test-secret-for-signing");
});

describe("비밀번호", () => {
  it("해시에는 원문이 없고, 맞는 비밀번호만 통과", async () => {
    const h = await hashPassword("abcd1234");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(h).not.toContain("abcd1234");
    expect(await verifyPassword("abcd1234", h)).toBe(true);
    expect(await verifyPassword("abcd1235", h)).toBe(false);
    expect(await verifyPassword("abcd1234", undefined)).toBe(false);
    expect(await hashPassword("abcd1234")).not.toBe(h); // 소금(salt)이 달라 매번 다른 해시
  });

  it("규칙: 8자 이상·글자+숫자, 아이디는 소문자 4~20자", () => {
    expect(passwordProblem("short1")).toBeTruthy();
    expect(passwordProblem("onlyletters")).toBeTruthy();
    expect(passwordProblem("letters123")).toBeNull();
    expect(normalizeLoginId("  Jiwoo_01 ")).toBe("jiwoo_01");
    expect(normalizeLoginId("ab")).toBeNull();
    expect(normalizeLoginId("한글아이디")).toBeNull();
  });
});

describe("로그인 상태 토큰", () => {
  it("서명이 맞으면 통과, 내용을 바꾸면 거부, 만료되면 거부", () => {
    const now = Date.UTC(2026, 11, 7);
    const t = createSessionToken("u_abc", 1, now)!;
    expect(verifySessionToken(t, now)?.u).toBe("u_abc");
    // 내용 위조: 다른 사용자로 바꾸고 서명은 그대로
    const [, sig] = t.split(".");
    const forged = `${Buffer.from(JSON.stringify({ u: "u_admin", v: 1, e: 9e9 })).toString("base64url")}.${sig}`;
    expect(verifySessionToken(forged, now)).toBeNull();
    expect(verifySessionToken(t, now + 91 * 86400_000)).toBeNull(); // 90일 지나면 만료
    expect(verifySessionToken("garbage", now)).toBeNull();
    expect(verifySessionToken(undefined, now)).toBeNull();
  });

  it("남은 기간이 60일보다 적으면 연장 대상", () => {
    const now = Date.UTC(2026, 11, 7);
    const p = verifySessionToken(createSessionToken("u", 1, now)!, now)!;
    expect(needsRenewal(p, now)).toBe(false);
    expect(needsRenewal(p, now + 31 * 86400_000)).toBe(true);
  });

  it("비밀키가 바뀌면 기존 토큰은 무효 (모두 로그아웃)", () => {
    const t = createSessionToken("u", 1)!;
    vi.stubEnv("CRON_SECRET", "rotated-secret");
    expect(verifySessionToken(t)).toBeNull();
    vi.stubEnv("CRON_SECRET", "test-secret-for-signing");
    expect(verifySessionToken(t)?.u).toBe("u");
  });

  it("카카오 본인 확인 표시는 같은 사람·10분 안에만", () => {
    const now = Date.now();
    const r = createReauthToken("u_1", now)!;
    expect(verifyReauthToken(r, "u_1", now)).toBe(true);
    expect(verifyReauthToken(r, "u_2", now)).toBe(false);
    expect(verifyReauthToken(r, "u_1", now + 11 * 60_000)).toBe(false);
  });
});

describe("잠금 범위", () => {
  it("로그인·소개 페이지·카카오 콜백·예약 작업·정적 파일만 열림", () => {
    for (const p of ["/login", "/tour", "/tour/home.png", "/api/auth/login", "/api/kakao/callback", "/api/cron/evening", "/_next/static/x.js", "/icon-192.png", "/manifest.json"]) {
      expect(isPublicPath(p)).toBe(true);
    }
    for (const p of ["/", "/movers", "/settings", "/stock/005930.KS", "/api/assistant", "/api/movers", "/api/kakao/login", "/api/kakao/me", "/api/ml/scores", "/tour/x", "/lab", "/api/lab"]) {
      expect(isPublicPath(p)).toBe(false);
    }
  });

  it("로그인 후 이동은 우리 사이트 안 경로만", () => {
    expect(safeNext("/movers?view=flow")).toBe("/movers?view=flow");
    expect(safeNext("https://evil.example")).toBe("/");
    expect(safeNext("//evil.example")).toBe("/");
    expect(safeNext("/\\evil.example")).toBe("/");
    expect(safeNext(null)).toBe("/");
  });
});
