import { NextRequest, NextResponse } from "next/server";
import { currentAccount, setSessionCookie } from "@/lib/auth/current";
import { hashPassword, normalizeLoginId, passwordProblem, verifyPassword } from "@/lib/auth/password";
import { REAUTH_COOKIE, verifyReauthToken } from "@/lib/auth/session";
import { findByLoginId, saveAccount } from "@/lib/auth/users";

// 본인 아이디·비밀번호 정하기/바꾸기 (로그인 상태에서만).
// 이미 비밀번호가 있으면 현재 비밀번호를 확인한다. 단, 10분 안에 카카오로 로그인한 경우(비밀번호를 잊은 경우)는
// forgot: true로 현재 비밀번호 없이 재설정 가능 — 카카오 본인 확인 표시 쿠키(ds_kakao_reauth)가 있어야 함.
// 바꾸면 다른 기기는 모두 로그아웃되고, 이 기기는 새 로그인 상태로 유지된다.
export async function POST(req: NextRequest) {
  const a = await currentAccount(req);
  if (!a) return NextResponse.json({ error: { code: "LOGIN_REQUIRED", message: "로그인이 필요해요" } }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { loginId?: unknown; newPassword?: unknown; currentPassword?: unknown; forgot?: unknown };
  const loginId = typeof body.loginId === "string" ? normalizeLoginId(body.loginId) : null;
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  const bad = (message: string) => NextResponse.json({ error: { code: "BAD_REQUEST", message } }, { status: 400 });

  if (!loginId) return bad("아이디는 영문 소문자·숫자·_ . - 로 4~20자예요");
  const problem = passwordProblem(newPassword);
  if (problem) return bad(problem);

  if (a.passwordHash) {
    if (body.forgot === true) {
      if (!verifyReauthToken(req.cookies.get(REAUTH_COOKIE)?.value, a.id)) return bad("비밀번호를 잊으셨다면 카카오로 다시 로그인한 뒤 10분 안에 바꿔 주세요");
    } else {
      const cur = typeof body.currentPassword === "string" ? body.currentPassword : "";
      if (!(await verifyPassword(cur, a.passwordHash))) return bad("현재 비밀번호가 맞지 않아요");
    }
  }

  const owner = await findByLoginId(loginId);
  if (owner && owner.id !== a.id) return bad("이미 쓰고 있는 아이디예요");

  const next = { ...a, loginId, passwordHash: await hashPassword(newPassword), sessionVersion: a.sessionVersion + 1 };
  await saveAccount(next, a);
  const res = NextResponse.json({ ok: true, loginId });
  setSessionCookie(res, req, next);
  return res;
}
