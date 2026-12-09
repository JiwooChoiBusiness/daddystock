import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportUser } from "@/lib/report/access";
import { latestBasDd } from "@/lib/report/data";
import { deleteReport, loadReport, pushVersion, saveReport } from "@/lib/report/store";

// 대시보드 하나: GET 열기(+최신 시세 기준일 — '새 데이터 있어요' 표시용) / PATCH {title} 제목 바꾸기 / DELETE
export async function GET(req: NextRequest, ctx: RouteContext<"/api/report/[id]">) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  const doc = await loadReport(a.id, (await ctx.params).id);
  if (!doc) return notFound();
  return NextResponse.json({ doc, latest: (await latestBasDd().catch(() => undefined)) ?? null }, { headers: NO_STORE });
}

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/report/[id]">) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  const doc = await loadReport(a.id, (await ctx.params).id);
  if (!doc) return notFound();
  const body = (await req.json().catch(() => ({}))) as { title?: unknown };
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";
  if (!title) return NextResponse.json({ error: { code: "BAD_TITLE", message: "제목을 입력해 주세요" } }, { status: 400, headers: NO_STORE });
  if (title !== doc.state.title) {
    doc.state.title = title;
    if (doc.state.html) await pushVersion(doc, "제목 변경");
    await saveReport(doc);
  }
  return NextResponse.json({ doc }, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/report/[id]">) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  await deleteReport(a.id, (await ctx.params).id);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
