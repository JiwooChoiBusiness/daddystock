import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { listAccounts } from "@/lib/auth/users";
import { loadAlerts } from "@/lib/alerts/priceStore";
import { latestRows } from "@/lib/lab/data";

// 관리자 점검 (읽기만): 계정마다 가격 알림 (아직 안 닿은 것·도착한 것). 처음 보는 계정은 예전 목표가·손절가를 알림으로 옮겨 둠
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
