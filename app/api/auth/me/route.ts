import { NextRequest, NextResponse } from "next/server";
import { currentViewer } from "@/lib/auth/current";
import { isGuestId } from "@/lib/auth/guest";
import { authEnforced } from "@/lib/auth/paths";
import { publicAccount } from "@/lib/auth/users";

// 지금 로그인한 사람 (비밀번호 해시 등은 내보내지 않음). 3분 체험 중이면 guest: true
export async function GET(req: NextRequest) {
  const a = await currentViewer(req);
  return NextResponse.json({ account: a ? { ...publicAccount(a), ...(isGuestId(a.id) ? { guest: true } : {}) } : null, enforced: authEnforced() }, { headers: { "Cache-Control": "no-store" } });
}
