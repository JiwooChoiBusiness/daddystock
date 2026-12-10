import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { readLLogs } from "@/lib/lab/llog";

// 관리자: 최근 n일 실험실 기록 (?days=7, 최대 90)
export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
  const days = Math.round(Number(req.nextUrl.searchParams.get("days")) || 7);
  const logs = await readLLogs(days);
  return NextResponse.json({ count: logs.length, logs }, { headers: { "Cache-Control": "no-store" } });
}
