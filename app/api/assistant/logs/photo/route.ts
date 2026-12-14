import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { readPhotoThumb } from "@/lib/assistant/qlog";

// 관리자 전용: 질문 기록에 붙은 차트 사진 미리보기 (차트 부분만 작게, 30일 보관) — ?id=기록id&day=YYYYMMDD
export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id") ?? "";
  const day = req.nextUrl.searchParams.get("day") ?? "";
  if (!/^[a-z0-9]{6,30}$/.test(id) || !/^\d{8}$/.test(day)) return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });
  const data = await readPhotoThumb(id, day);
  if (!data) return NextResponse.json({ error: { code: "NOT_FOUND", message: "사진이 없어요 (30일이 지났거나 남기지 않은 질문)" } }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ src: `data:image/jpeg;base64,${data}` }, { headers: { "Cache-Control": "private, max-age=3600" } });
}
