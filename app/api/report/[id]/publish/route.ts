import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportUser } from "@/lib/report/access";
import { loadReport, publish, unpublish } from "@/lib/report/store";
import { MAX_HOME } from "@/lib/report/types";

// 내 홈에 게시: POST {ver?} (없으면 최신 버전) / DELETE 내리기. 홈 탭은 계정별
export async function POST(req: NextRequest, ctx: RouteContext<"/api/report/[id]/publish">) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  const doc = await loadReport(a.id, (await ctx.params).id);
  if (!doc) return notFound();
  const b = (await req.json().catch(() => ({}))) as { ver?: unknown };
  const ver = Number(b.ver) || doc.versions.at(-1)?.n;
  if (!ver || !doc.versions.some((v) => v.n === ver)) return NextResponse.json({ error: { code: "NO_VERSION", message: "게시할 버전이 없어요" } }, { status: 400, headers: NO_STORE });
  if (!(await publish(doc, ver))) {
    return NextResponse.json({ error: { code: "HOME_FULL", message: `홈에는 ${MAX_HOME}개까지 게시할 수 있어요. 다른 것을 내린 뒤 해 주세요` } }, { status: 409, headers: NO_STORE });
  }
  return NextResponse.json({ doc }, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/report/[id]/publish">) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  const doc = await loadReport(a.id, (await ctx.params).id);
  if (!doc) return notFound();
  await unpublish(doc);
  return NextResponse.json({ doc }, { headers: NO_STORE });
}
