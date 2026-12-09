import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { listHome, listReports, reorderHome } from "@/lib/report/store";

// 내 홈에 게시한 대시보드 (카드: 이름·설명·버전). 리포트를 못 쓰는 계정이면 빈 목록 / PUT {order: id[]} 순서 바꾸기
export async function GET(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return NextResponse.json({ items: [] }, { headers: NO_STORE });
  const [home, list] = await Promise.all([listHome(a.id), listReports(a.id)]);
  const meta = new Map(list.map((x) => [x.id, x]));
  const items = home.filter((h) => meta.has(h.id)).map((h) => ({ ...h, summary: meta.get(h.id)!.summary, updated: meta.get(h.id)!.updated }));
  return NextResponse.json({ items }, { headers: NO_STORE });
}

export async function PUT(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as { order?: unknown };
  const order = Array.isArray(b.order) ? b.order.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
  return NextResponse.json({ items: await reorderHome(a.id, order) }, { headers: NO_STORE });
}
