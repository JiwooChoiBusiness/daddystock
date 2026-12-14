import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { loadRequests, newFeedId, saveRequests } from "@/lib/feed/store";

// 인플루언서 요청: GET 내가 보낸 요청 / POST {name, link?, memo?} 보내기 — 관리자 화면 '요청' 탭에 모임
const bad = (message: string) => NextResponse.json({ error: { code: "BAD_REQUEST", message } }, { status: 400, headers: NO_STORE });

export async function GET(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const mine = (await loadRequests()).filter((r) => r.who.account === a.id).slice(0, 20);
  return NextResponse.json({ items: mine }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as { name?: unknown; link?: unknown; memo?: unknown };
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 40) : "";
  if (name.length < 2) return bad("이름을 적어 주세요");
  const link = typeof b.link === "string" && /^https?:\/\//.test(b.link.trim()) ? b.link.trim().slice(0, 300) : undefined;
  const memo = typeof b.memo === "string" && b.memo.trim() ? b.memo.trim().slice(0, 200) : undefined;
  const all = await loadRequests();
  if (all.some((r) => r.who.account === a.id && r.status === "pending" && r.name === name)) return bad("이미 요청한 사람이에요");
  if (all.filter((r) => r.who.account === a.id && r.status === "pending").length >= 10) return bad("기다리는 요청이 많아요. 조금 뒤에 다시 해 주세요");
  const item = { id: newFeedId("rq"), at: Date.now(), who: { account: a.id, name: a.name }, name, link, memo, status: "pending" as const };
  await saveRequests([item, ...all]);
  console.info(`[feed] request ${a.id} ${name}`);
  return NextResponse.json({ ok: true, item }, { headers: NO_STORE });
}
