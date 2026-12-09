import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportUser } from "@/lib/report/access";
import { loadReport, loadSnap, pushVersion, saveReport } from "@/lib/report/store";

// 버전: GET 그 버전 화면(지금 데이터로 그림) / POST 'Vn 에서 이어가기' — 그 스냅을 새 버전으로 올림
async function open(req: NextRequest, ctx: RouteContext<"/api/report/[id]/versions/[n]">) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return { res: a };
  const { id, n } = await ctx.params;
  const doc = await loadReport(a.id, id);
  if (!doc) return { res: notFound() };
  const snap = await loadSnap(doc, Number(n));
  if (!snap) return { res: NextResponse.json({ error: { code: "NO_VERSION", message: "그 버전을 찾지 못했어요" } }, { status: 404, headers: NO_STORE }) };
  return { doc, snap, n: Number(n) };
}

export async function GET(req: NextRequest, ctx: RouteContext<"/api/report/[id]/versions/[n]">) {
  const r = await open(req, ctx);
  if ("res" in r) return r.res;
  return NextResponse.json({ snap: r.snap }, { headers: NO_STORE });
}

export async function POST(req: NextRequest, ctx: RouteContext<"/api/report/[id]/versions/[n]">) {
  const r = await open(req, ctx);
  if ("res" in r) return r.res;
  const { doc, snap, n } = r;
  doc.state = { ...doc.state, title: snap.title, html: snap.html, summary: snap.summary };
  const ver = await pushVersion(doc, `V${n}에서 이어가기`);
  doc.messages.push({ role: "agent", text: `V${n} 시점의 대시보드로 되돌렸어요. 이어서 요청해 주세요.`, at: Date.now(), ver });
  await saveReport(doc);
  return NextResponse.json({ doc }, { headers: NO_STORE });
}
