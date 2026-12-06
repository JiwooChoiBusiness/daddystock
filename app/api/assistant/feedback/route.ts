import { NextRequest, NextResponse } from "next/server";
import { flagQLog } from "@/lib/assistant/qlog";

// 답 아래 "이상해요" — 그 질문 기록에 표시를 남긴다 (분석할 때 먼저 봄)
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { id?: unknown; day?: unknown; note?: unknown };
  const id = typeof body.id === "string" && /^[a-z0-9]{6,20}$/.test(body.id) ? body.id : null;
  const day = typeof body.day === "string" && /^\d{8}$/.test(body.day) ? body.day : null;
  if (!id || !day) return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });
  await flagQLog(id, day, typeof body.note === "string" ? body.note : undefined);
  return NextResponse.json({ ok: true });
}
