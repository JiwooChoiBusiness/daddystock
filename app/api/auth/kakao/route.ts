import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { safeNext } from "@/lib/auth/current";
import { authorizeUrl, kakaoConfigured } from "@/lib/kakao/api";

// "카카오로 로그인" 시작 — 기존 카카오 콜백 주소(/api/kakao/callback)를 그대로 쓰고, state 쿠키로 '로그인'임을 구분한다.
// (카카오 개발자 콘솔에 새 주소를 등록할 필요 없음). 로그인에는 닉네임만 요청 — 알림 연결(talk_message)은 건드리지 않음.
export async function GET(req: NextRequest) {
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  if (!kakaoConfigured()) return NextResponse.redirect(new URL("/login?error=kakao-not-configured", req.nextUrl.origin));
  const state = `login.${randomBytes(16).toString("base64url")}`;
  const res = NextResponse.redirect(authorizeUrl(req.nextUrl.origin, state, ["profile_nickname"]));
  const opts = { httpOnly: true, secure: req.nextUrl.protocol === "https:", sameSite: "lax" as const, maxAge: 600, path: "/api/kakao" };
  res.cookies.set("kakao_login_state", state, opts);
  res.cookies.set("kakao_login_next", next, opts);
  return res;
}
