import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { authorizeUrl, kakaoConfigured } from "@/lib/kakao/api";

// "카카오로 연결" 시작 — CSRF 방지 state를 쿠키에 심고 카카오 동의 화면으로 이동
export async function GET(req: NextRequest) {
  if (!kakaoConfigured()) {
    return NextResponse.redirect(new URL("/settings?kakao=not-configured", req.nextUrl.origin));
  }
  const state = randomBytes(16).toString("base64url");
  const res = NextResponse.redirect(authorizeUrl(req.nextUrl.origin, state));
  res.cookies.set("kakao_oauth_state", state, {
    httpOnly: true,
    secure: req.nextUrl.protocol === "https:",
    sameSite: "lax",
    maxAge: 600,
    path: "/api/kakao",
  });
  return res;
}
