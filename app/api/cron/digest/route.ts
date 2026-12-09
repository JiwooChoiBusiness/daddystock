import { NextRequest, NextResponse } from "next/server";
import { ensurePrevMonthDigest } from "@/lib/admin/digest";

// 매일 아침(예약 작업): 지난달 월간 보관본이 없으면 만든다 (데이터 비서·리포트 기록은 90일 뒤 지워짐). 알림·외부 호출 없음
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  return NextResponse.json(await ensurePrevMonthDigest(), { headers: { "Cache-Control": "no-store" } });
}
