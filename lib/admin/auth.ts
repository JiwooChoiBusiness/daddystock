// 관리자 확인: 관리자 계정으로 로그인했거나(설정 화면에서 보기) Bearer CRON_SECRET (예약 작업·도구)
import type { NextRequest } from "next/server";
import { currentAccount, isAdminRequest } from "@/lib/auth/current";

export async function isAdmin(req: NextRequest): Promise<boolean> {
  if (isAdminRequest(req)) return true;
  return (await currentAccount(req))?.role === "admin";
}
