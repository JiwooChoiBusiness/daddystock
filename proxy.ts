// 로그인 잠금 (Next.js 16의 Proxy = 예전 Middleware).
// AUTH_ENFORCE=1일 때만 잠근다 — 꺼져 있으면 지금처럼 누구나 접속 (로그인은 해도 되고 안 해도 됨).
// 여기서는 쿠키 서명·만료만 빠르게 확인하고(저장소 조회 없음), 계정을 바꾸는 API는 lib/auth/current.ts로 완전 확인한다.
import { NextResponse, type NextRequest } from "next/server";
import { authEnforced, isPublicPath } from "@/lib/auth/paths";
import { createSessionToken, needsRenewal, SESSION_COOKIE, sessionCookieOptions, verifySessionToken } from "@/lib/auth/session";

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const session = verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);

  // 관리자 스크립트(시험 채점 등)는 Bearer CRON_SECRET으로 통과 — 각 API가 다시 확인함
  const secret = process.env.CRON_SECRET;
  const admin = !!secret && req.headers.get("authorization") === `Bearer ${secret}`;

  if (!session && !admin && authEnforced() && !isPublicPath(pathname)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: { code: "LOGIN_REQUIRED", message: "로그인이 필요해요" } }, { status: 401 });
    }
    const login = new URL("/login", req.url);
    login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }

  // 쓸 때마다 로그인 유지 기간 연장 (90일)
  const res = NextResponse.next();
  if (session && needsRenewal(session)) {
    const token = createSessionToken(session.u, session.v);
    if (token) res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(req.nextUrl.protocol === "https:"));
  }
  return res;
}

export const config = {
  // 빌드 파일·이미지는 건너뜀
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon-192.png|icon-512.png).*)"],
};
