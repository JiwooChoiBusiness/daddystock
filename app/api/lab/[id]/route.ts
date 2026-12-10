import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportViewer } from "@/lib/report/access";
import { deleteStrategy, getStrategy, saveStrategy } from "@/lib/lab/store";
import { latestRows, refOf } from "@/lib/lab/data";

// 전략 하나: GET / PATCH {title} 이름 · {code} 보는 종목 / DELETE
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
  await deleteStrategy(a.id, (await ctx.params).id);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
