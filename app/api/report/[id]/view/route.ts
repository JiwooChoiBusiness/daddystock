import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportViewer } from "@/lib/report/access";
import { latestBasDd } from "@/lib/report/data";
import { loadReport, loadSnap } from "@/lib/report/store";
import type { ReportView } from "@/lib/report/types";

// 보기 전용 (홈 탭 · 목록 썸네일): ?ver=published 면 홈에 게시한 버전, 아니면 지금 화면. 썸네일(?thumb=1)은 행을 줄여 가볍게
export async function GET(req: NextRequest, ctx: RouteContext<"/api/report/[id]/view">) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const doc = await loadReport(a.id, (await ctx.params).id);
  if (!doc) return notFound();
  const wantPub = req.nextUrl.searchParams.get("ver") === "published";
  const thumb = req.nextUrl.searchParams.get("thumb") === "1";
  let { title, html, summary } = doc.state;
  let ver: number | null = doc.versions.at(-1)?.n ?? null;
  if (wantPub && doc.publishedVer) {
    const snap = await loadSnap(doc, doc.publishedVer);
    if (snap) ({ title, html, summary } = snap);
    ver = doc.publishedVer;
  }
  const sources = thumb ? doc.state.sources.map((s) => ({ ...s, rows: s.rows.slice(0, 300) })) : doc.state.sources;
  const view: ReportView = { id: doc.id, ver, title, summary, html, sources, latest: thumb ? null : ((await latestBasDd().catch(() => undefined)) ?? null) };
  return NextResponse.json(view, { headers: NO_STORE });
}
