import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportViewer } from "@/lib/report/access";
import { deleteStrategy, getStrategy, saveStrategy } from "@/lib/lab/store";
import { latestRows, refOf } from "@/lib/lab/data";
import { llogWho, writeLLog } from "@/lib/lab/llog";

// 전략 하나: GET / PATCH {title} 이름 · {code} 보는 종목 / DELETE (실험실 기록에 남김)
export async function GET(req: NextRequest, ctx: RouteContext<"/api/lab/[id]">) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const s = await getStrategy(a.id, (await ctx.params).id);
  return s ? NextResponse.json({ strategy: s }, { headers: NO_STORE }) : notFound();
}

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/lab/[id]">) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const s = await getStrategy(a.id, (await ctx.params).id);
  if (!s) return notFound();
  const b = (await req.json().catch(() => ({}))) as { title?: unknown; code?: unknown };
  if (typeof b.title === "string" && b.title.trim()) s.title = b.title.trim().slice(0, 30);
  if (typeof b.code === "string" && b.code !== s.code) {
    const ref = refOf(await latestRows(), b.code);
    if (ref) Object.assign(s, ref);
  }
  await saveStrategy(a.id, s);
  return NextResponse.json({ strategy: s }, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/lab/[id]">) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const id = (await ctx.params).id;
  const s = await getStrategy(a.id, id);
  await deleteStrategy(a.id, id);
  // 빈 전략(대화 전)을 지운 건 기록 안 함
  if (s && s.versions.length) await writeLLog({ at: Date.now(), who: llogWho(a, req), kind: "delete", strategy: { id, title: s.title }, stock: { code: s.code, name: s.name }, ms: 0, n: s.versions.length });
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
