import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportUser } from "@/lib/report/access";
import { listReports, listWorkspaces, loadReport, saveReport, saveWorkspaces } from "@/lib/report/store";

// 워크스페이스: POST {name} 추가 · PATCH {from, to} 이름 바꾸기 · DELETE {name} 지우기(안의 대시보드는 '전체'로)
const clean = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 30) : "");

export async function POST(req: NextRequest) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  const name = clean(((await req.json().catch(() => ({}))) as { name?: unknown }).name);
  if (!name) return NextResponse.json({ error: { code: "BAD_NAME", message: "이름을 입력해 주세요" } }, { status: 400, headers: NO_STORE });
  const list = await listWorkspaces(a.id);
  if (!list.includes(name)) await saveWorkspaces(a.id, [...list, name]);
  return NextResponse.json({ workspaces: await listWorkspaces(a.id) }, { headers: NO_STORE });
}

/** 안의 대시보드들 워크스페이스 바꾸기 */
async function moveAll(owner: string, from: string, to: string | undefined) {
  for (const it of (await listReports(owner)).filter((x) => x.ws === from)) {
    const doc = await loadReport(owner, it.id);
    if (!doc) continue;
    doc.ws = to;
    await saveReport(doc);
  }
}

export async function PATCH(req: NextRequest) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as { from?: unknown; to?: unknown };
  const from = clean(b.from);
  const to = clean(b.to);
  if (!from || !to) return NextResponse.json({ error: { code: "BAD_NAME", message: "이름을 입력해 주세요" } }, { status: 400, headers: NO_STORE });
  await saveWorkspaces(a.id, (await listWorkspaces(a.id)).map((x) => (x === from ? to : x)));
  await moveAll(a.id, from, to);
  return NextResponse.json({ workspaces: await listWorkspaces(a.id) }, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  const name = clean(((await req.json().catch(() => ({}))) as { name?: unknown }).name);
  await saveWorkspaces(a.id, (await listWorkspaces(a.id)).filter((x) => x !== name));
  await moveAll(a.id, name, undefined);
  return NextResponse.json({ workspaces: await listWorkspaces(a.id) }, { headers: NO_STORE });
}
