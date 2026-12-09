// 리포트 에이전트 쓰는 사람 확인 — 지금은 관리자만(시험 기간). REPORT_PUBLIC=1 이면 로그인한 모두.
import { NextResponse, type NextRequest } from "next/server";
import { currentAccount } from "@/lib/auth/current";
import type { Account } from "@/lib/auth/users";

export const NO_STORE = { "Cache-Control": "no-store" };

export async function reportUser(req: NextRequest): Promise<Account | NextResponse> {
  const a = await currentAccount(req);
  if (!a) return NextResponse.json({ error: { code: "LOGIN_REQUIRED", message: "로그인이 필요해요" } }, { status: 401, headers: NO_STORE });
  if (a.role !== "admin" && process.env.REPORT_PUBLIC !== "1") {
    return NextResponse.json({ error: { code: "FORBIDDEN", message: "아직 관리자만 쓸 수 있어요" } }, { status: 403, headers: NO_STORE });
  }
  return a;
}

export const notFound = () => NextResponse.json({ error: { code: "NOT_FOUND", message: "대시보드를 찾지 못했어요" } }, { status: 404, headers: NO_STORE });
