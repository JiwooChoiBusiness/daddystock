import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { buildDigest, listDigestMonths, loadDigest, prevMonth, saveDigest } from "@/lib/admin/digest";

// 관리자: 월간 보관본 — ?m=YYYYMM 그 달 (없고 &build=1 이면 지금 만듦: 끝난 달이면 저장, 진행 중인 달은 보기만), m 없으면 있는 달 목록
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
  const m = req.nextUrl.searchParams.get("m") ?? "";
  if (!m) return NextResponse.json({ months: await listDigestMonths() }, { headers: { "Cache-Control": "no-store" } });
  if (!/^\d{6}$/.test(m)) return NextResponse.json({ error: { code: "BAD_MONTH" } }, { status: 400 });
  let d = await loadDigest(m);
  if (!d && req.nextUrl.searchParams.get("build") === "1") {
    d = await buildDigest(m);
    // 끝난 달만 저장 — 진행 중인 달을 저장하면 월초 예약 작업이 '이미 있음'으로 건너뛰어 반쪽만 남음
    if (m <= prevMonth()) await saveDigest(d);
  }
  if (!d) return NextResponse.json({ error: { code: "NOT_FOUND", message: "그 달 보관본이 없어요" } }, { status: 404 });
  return NextResponse.json(d, { headers: { "Cache-Control": "no-store" } });
}
