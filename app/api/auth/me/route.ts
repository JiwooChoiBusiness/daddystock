import { NextRequest, NextResponse } from "next/server";
import { currentAccount } from "@/lib/auth/current";
import { authEnforced } from "@/lib/auth/paths";
import { publicAccount } from "@/lib/auth/users";

// 지금 로그인한 사람 (비밀번호 해시 등은 내보내지 않음)
export async function GET(req: NextRequest) {
  const a = await currentAccount(req);
  return NextResponse.json({ account: a ? publicAccount(a) : null, enforced: authEnforced() }, { headers: { "Cache-Control": "no-store" } });
}
