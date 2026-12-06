// 요청한 사람이 누구인지 (서버 전용) — 쿠키 서명 확인 + 계정 상태·세션 버전까지 확인한다.
// proxy.ts는 빠른 1차 확인(서명·만료)만 하고, 계정을 바꾸는 API는 여기서 완전 확인한다.
import type { NextRequest, NextResponse } from "next/server";
import { getAccount, type Account } from "./users";
import { createSessionToken, SESSION_COOKIE, sessionCookieOptions, verifySessionToken } from "./session";

export async function currentAccount(req: NextRequest): Promise<Account | null> {
  const p = verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
  if (!p) return null;
  const a = await getAccount(p.u);
  if (!a || a.status !== "active" || a.sessionVersion !== p.v) return null;
  return a;
}

/** 로그인 쿠키 심기 */
export function setSessionCookie(res: NextResponse, req: NextRequest, a: Account): boolean {
  const token = createSessionToken(a.id, a.sessionVersion);
  if (!token) return false;
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(req.nextUrl.protocol === "https:"));
  return true;
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
}

/** 관리자 API: Bearer CRON_SECRET */
export const isAdminRequest = (req: NextRequest) =>
  !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;

export const clientIp = (req: NextRequest) => (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";

/** 로그인 후 돌아갈 곳 — 우리 사이트 안의 경로만 허용 (외부로 튕기는 공격 방지) */
export function safeNext(v: string | null | undefined): string {
  if (!v || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) return "/";
  return v;
}
