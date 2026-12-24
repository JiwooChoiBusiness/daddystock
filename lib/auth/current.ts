// 요청한 사람이 누구인지 (서버 전용) — 쿠키 서명 확인 + 계정 상태·세션 버전까지 확인한다.
// proxy.ts는 빠른 1차 확인(서명·만료)만 하고, 계정을 바꾸는 API는 여기서 완전 확인한다.
import type { NextRequest, NextResponse } from "next/server";
import { getAccount, type Account } from "./users";
import { GUEST_NAME, GUEST_UNTIL_COOKIE } from "./guest";
import { guestTooBusy } from "./guestLimit";
import { createSessionToken, GUEST_COOKIE, SESSION_COOKIE, sessionCookieOptions, verifyGuestToken, verifySessionToken } from "./session";

export async function currentAccount(req: NextRequest): Promise<Account | null> {
  const p = verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
  if (!p) return null;
  const a = await getAccount(p.u);
  if (!a || a.status !== "active" || a.sessionVersion !== p.v) return null;
  return a;
}

/**
 * 로그인한 사람 또는 3분 체험 중인 게스트. 자기 자료를 만들고 보는 화면(실험실·모의 계좌·리포트·데이터 비서…)만 이걸 쓴다.
 * 계정을 바꾸거나 관리자를 확인하는 곳은 반드시 currentAccount — 게스트는 계정이 아니라서 거기선 null
 */
export async function currentViewer(req: NextRequest): Promise<Account | null> {
  const a = await currentAccount(req);
  if (a) return a;
  const g = verifyGuestToken(req.cookies.get(GUEST_COOKIE)?.value);
  if (!g || (await guestTooBusy(g.g))) return null;
  return { id: g.g, name: GUEST_NAME, role: "user", status: "active", sessionVersion: 0, createdAt: 0, updatedAt: 0 };
}

/** 로그인 쿠키 심기 (체험 중이었으면 체험은 끝냄) */
export function setSessionCookie(res: NextResponse, req: NextRequest, a: Account): boolean {
  const token = createSessionToken(a.id, a.sessionVersion);
  if (!token) return false;
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(req.nextUrl.protocol === "https:"));
  clearGuestCookies(res);
  return true;
}

function clearGuestCookies(res: NextResponse) {
  for (const name of [GUEST_COOKIE, GUEST_UNTIL_COOKIE]) res.cookies.set(name, "", { path: "/", maxAge: 0 });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  clearGuestCookies(res);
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
