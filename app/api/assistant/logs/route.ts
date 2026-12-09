import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { readQLogs } from "@/lib/assistant/qlog";

// 관리자 전용 (관리자 계정 로그인 또는 Bearer CRON_SECRET): 최근 n일 질문 기록 — ?days=7 (최대 90), ?flagged=1 이면 "이상해요" 표시된 것만
export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  const days = Math.round(Number(req.nextUrl.searchParams.get("days")) || 7);
  let logs = await readQLogs(days);
  if (req.nextUrl.searchParams.get("flagged") === "1") logs = logs.filter((l) => l.flagged);
  return NextResponse.json({ count: logs.length, logs }, { headers: { "Cache-Control": "no-store" } });
}
