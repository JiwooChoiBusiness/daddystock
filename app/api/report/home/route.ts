import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportUser } from "@/lib/report/access";
import { listHome } from "@/lib/report/store";

// 내 홈에 게시한 대시보드 (탭 이름·버전). 리포트를 못 쓰는 계정이면 빈 목록
export async function GET(req: NextRequest) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return NextResponse.json({ items: [] }, { headers: NO_STORE });
  return NextResponse.json({ items: await listHome(a.id) }, { headers: NO_STORE });
}
