import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { buildDigest, listDigestMonths, loadDigest, saveDigest } from "@/lib/admin/digest";

// 관리자: 월간 보관본 — ?m=YYYYMM 그 달 (없고 &build=1 이면 지금 만들어 저장), m 없으면 있는 달 목록
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
  const m = req.nextUrl.searchParams.get("m") ?? "";
  if (!m) return NextResponse.json({ months: await listDigestMonths() }, { headers: { "Cache-Control": "no-store" } });
  if (!/^\d{6}$/.test(m)) return NextResponse.json({ error: { code: "BAD_MONTH" } }, { status: 400 });
  let d = await loadDigest(m);
  if (!d && req.nextUrl.searchParams.get("build") === "1") {
    d = await buildDigest(m);
    await saveDigest(d);
  }
  if (!d) return NextResponse.json({ error: { code: "NOT_FOUND", message: "그 달 보관본이 없어요" } }, { status: 404 });
  return NextResponse.json(d, { headers: { "Cache-Control": "no-store" } });
}
