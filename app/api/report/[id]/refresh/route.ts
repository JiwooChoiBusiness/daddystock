import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportViewer } from "@/lib/report/access";
import { latestBasDd, refreshSources } from "@/lib/report/data";
import { loadReport, saveReport } from "@/lib/report/store";

export const maxDuration = 60;

// 데이터 새로고침: 저장해 둔 조회만 다시 (AI 호출 없음, HTML 은 그대로)
export async function POST(req: NextRequest, ctx: RouteContext<"/api/report/[id]/refresh">) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const doc = await loadReport(a.id, (await ctx.params).id);
  if (!doc) return notFound();
  const { sources, failed } = await refreshSources(doc.state.sources);
  doc.state.sources = sources;
  await saveReport(doc);
  return NextResponse.json({ doc, failed, latest: (await latestBasDd().catch(() => undefined)) ?? null }, { headers: NO_STORE });
}
