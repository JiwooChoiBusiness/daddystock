import { NextRequest, NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/auth/current";
import { findByKakaoId, listAccounts, newAccountId, publicAccount, saveAccount, type Role } from "@/lib/auth/users";
import { listKakaoUsers } from "@/lib/kakao/store";

// 관리자 전용 (Bearer CRON_SECRET) — 회원가입 대신 관리자가 계정을 만든다.
// GET: 계정 목록 (해시 제외)
// POST { name, role?, kakaoNickname? }: 계정 생성. kakaoNickname을 주면 이미 저녁 알림에 연결된 카카오 사용자의 회원번호로
//   카카오를 미리 연결 → 그 사람은 처음에 "카카오로 로그인"만 하면 되고, 아이디·비밀번호는 본인이 설정에서 정한다.
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  const accounts = await listAccounts();
  return NextResponse.json({ accounts: accounts.map((a) => ({ ...publicAccount(a), status: a.status, createdAt: a.createdAt })) });
}

export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { name?: unknown; role?: unknown; kakaoNickname?: unknown };
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 20) : "";
  if (!name) return NextResponse.json({ error: { code: "BAD_REQUEST", message: "name 필요" } }, { status: 400 });
  const role: Role = body.role === "admin" ? "admin" : "user";

  let kakaoId: string | undefined;
  if (typeof body.kakaoNickname === "string" && body.kakaoNickname) {
    const matches = (await listKakaoUsers()).filter((u) => u.nickname === body.kakaoNickname);
    if (matches.length !== 1) {
      return NextResponse.json({ error: { code: "KAKAO_NOT_FOUND", message: `알림 연결된 카카오 닉네임과 정확히 1명이 일치해야 해요 (${matches.length}명)` } }, { status: 400 });
    }
    kakaoId = String(matches[0].kakaoId);
    if (await findByKakaoId(kakaoId)) return NextResponse.json({ error: { code: "ALREADY", message: "이미 그 카카오로 만든 계정이 있어요" } }, { status: 409 });
  }

  const now = Date.now();
  const account = { id: newAccountId(), name, kakaoId, role, status: "active" as const, sessionVersion: 1, createdAt: now, updatedAt: now };
  await saveAccount(account, null);
  return NextResponse.json({ account: publicAccount(account) });
}
