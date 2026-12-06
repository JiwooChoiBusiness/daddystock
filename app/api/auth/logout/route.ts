import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, currentAccount } from "@/lib/auth/current";
import { saveAccount } from "@/lib/auth/users";

// 로그아웃. { all: true }면 이 계정의 모든 기기에서 로그아웃 (세션 버전 올림)
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { all?: unknown };
  if (body.all === true) {
    const a = await currentAccount(req);
    if (a) await saveAccount({ ...a, sessionVersion: a.sessionVersion + 1 }, a);
  }
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
}
