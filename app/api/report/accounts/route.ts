import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportUser } from "@/lib/report/access";
import { listAccounts } from "@/lib/auth/users";

// 대시보드를 보낼 수 있는 다른 계정 (관리자만) — 이름·역할만
export async function GET(req: NextRequest) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  if (a.role !== "admin") return NextResponse.json({ accounts: [] }, { headers: NO_STORE });
  const accounts = (await listAccounts()).filter((x) => x.id !== a.id && x.status === "active").map((x) => ({ id: x.id, name: x.name, role: x.role }));
  return NextResponse.json({ accounts }, { headers: NO_STORE });
}
