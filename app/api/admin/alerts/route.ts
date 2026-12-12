import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { listAccounts } from "@/lib/auth/users";
import { loadAlerts, saveAlerts } from "@/lib/alerts/priceStore";
import { latestRows } from "@/lib/lab/data";

// 관리자 점검: GET 계정마다 가격 알림 (아직 안 닿은 것·도착한 것, 처음 보는 계정은 예전 목표가·손절가를 알림으로 옮겨 둠)
// DELETE ?account=<이름>&id=<알림 id> — 다른 계정의 알림 지우기 (사용자 요청이 있을 때만)
export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
  const rows = await latestRows();
  const names = new Map(rows.map((r) => [r.code, r.name]));
  const close = new Map(rows.map((r) => [r.code, r.close]));
  const accounts = [];
  for (const acct of await listAccounts()) {
    const items = await loadAlerts(acct.id, names);
    accounts.push({ name: acct.name, items: items.map((a) => ({ ...a, lastClose: close.get(a.symbol.slice(0, 6)) ?? null })) });
  }
  return NextResponse.json({ accounts }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
  const name = req.nextUrl.searchParams.get("account") ?? "";
  const id = req.nextUrl.searchParams.get("id") ?? "";
  const acct = (await listAccounts()).find((a) => a.name === name);
  if (!acct) return NextResponse.json({ error: { code: "NOT_FOUND", message: "그 계정이 없어요" } }, { status: 404 });
  const items = await loadAlerts(acct.id);
  const gone = items.find((x) => x.id === id);
  if (!gone) return NextResponse.json({ error: { code: "NOT_FOUND", message: "그 알림이 없어요" } }, { status: 404 });
  await saveAlerts(acct.id, items.filter((x) => x.id !== id));
  console.info(`[admin] alert deleted ${acct.id} ${gone.symbol} ${gone.dir} ${gone.price}`);
  return NextResponse.json({ ok: true, deleted: { name: gone.name, dir: gone.dir, price: gone.price } }, { headers: { "Cache-Control": "no-store" } });
}
