import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportUser } from "@/lib/report/access";
import { getAccount } from "@/lib/auth/users";
import { listReports, loadReport, loadSnap, newReport, publish, pushVersion, saveReport } from "@/lib/report/store";
import { MAX_HOME } from "@/lib/report/types";

// 다른 계정에 보내기 (관리자만): {to: 계정 id} — 홈에 게시한 버전(없으면 지금 화면)을 데이터와 함께 그 계정으로 복사하고 그 사람 홈 '내 리포트'에 게시.
// 같은 대시보드를 다시 보내면 새로 만들지 않고 그 복사본을 갱신(새 버전).
export async function POST(req: NextRequest, ctx: RouteContext<"/api/report/[id]/share">) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  if (a.role !== "admin") return NextResponse.json({ error: { code: "FORBIDDEN", message: "관리자만 보낼 수 있어요" } }, { status: 403, headers: NO_STORE });
  const src = await loadReport(a.id, (await ctx.params).id);
  if (!src) return notFound();
  const body = (await req.json().catch(() => ({}))) as { to?: unknown };
  const to = typeof body.to === "string" ? await getAccount(body.to) : null;
  if (!to || to.status !== "active" || to.id === a.id) return NextResponse.json({ error: { code: "NO_ACCOUNT", message: "보낼 계정을 찾지 못했어요" } }, { status: 400, headers: NO_STORE });

  const snap = src.publishedVer ? await loadSnap(src, src.publishedVer) : null;
  const shown = snap ?? { title: src.state.title, html: src.state.html, summary: src.state.summary };
  if (!shown.html) return NextResponse.json({ error: { code: "EMPTY", message: "보낼 화면이 아직 없어요" } }, { status: 400, headers: NO_STORE });

  // 이미 보낸 복사본이 있으면 갱신
  let doc = null;
  for (const it of await listReports(to.id)) {
    const d = await loadReport(to.id, it.id);
    if (d?.from?.id === src.id && d.from.owner === a.id) {
      doc = d;
      break;
    }
  }
  const fresh = !doc;
  if (!doc) doc = newReport(to.id, shown.title);
  doc.from = { owner: a.id, id: src.id, name: a.name };
  doc.state = { title: shown.title, html: shown.html, summary: shown.summary, sources: JSON.parse(JSON.stringify(src.state.sources)) };
  const ver = await pushVersion(doc, fresh ? `${a.name}님이 보냄` : `${a.name}님이 다시 보냄`);
  doc.messages.push({ role: "agent", text: `${a.name}님이 보낸 대시보드예요.`, at: Date.now(), ver });
  if (!(await publish(doc, ver))) {
    await saveReport(doc);
    return NextResponse.json({ error: { code: "HOME_FULL", message: `${to.name}님 홈이 가득 찼어요 (${MAX_HOME}개). 복사는 했고 게시는 못 했어요` } }, { status: 409, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, to: to.name, updated: !fresh }, { headers: NO_STORE });
}
