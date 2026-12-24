// 리포트 에이전트 쓰는 사람 확인 — 로그인한 누구나 자기 계정의 대시보드를 만들고·고치고·봄. 다른 계정에 보내기는 관리자만(share 라우트).
// 3분 체험 게스트도 통과한다 (자기 자료만, 잠깐 보관 — lib/auth/guest.ts).
import { NextResponse, type NextRequest } from "next/server";
import { currentViewer } from "@/lib/auth/current";
import type { Account } from "@/lib/auth/users";

export const NO_STORE = { "Cache-Control": "no-store" };

/** 리포트 쓰기 (만들기·고치기) — 2026-12-10 전체 공개: 로그인한 누구나 (자기 계정 것만). REPORT_PUBLIC=0 이면 다시 관리자만 */
export async function reportUser(req: NextRequest): Promise<Account | NextResponse> {
  const a = await currentViewer(req);
  if (!a) return NextResponse.json({ error: { code: "LOGIN_REQUIRED", message: "로그인이 필요해요" } }, { status: 401, headers: NO_STORE });
  if (a.role !== "admin" && process.env.REPORT_PUBLIC === "0") {
    return NextResponse.json({ error: { code: "FORBIDDEN", message: "아직 관리자만 쓸 수 있어요" } }, { status: 403, headers: NO_STORE });
  }
  return a;
}

export const notFound = () => NextResponse.json({ error: { code: "NOT_FOUND", message: "대시보드를 찾지 못했어요" } }, { status: 404, headers: NO_STORE });

/** 보기 전용 (자기 계정의 대시보드만 — 로그인한 누구나) */
export async function reportViewer(req: NextRequest): Promise<Account | NextResponse> {
  const a = await currentViewer(req);
  if (!a) return NextResponse.json({ error: { code: "LOGIN_REQUIRED", message: "로그인이 필요해요" } }, { status: 401, headers: NO_STORE });
  return a;
}
