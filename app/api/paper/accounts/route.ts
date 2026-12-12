import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { listPaperAccounts } from "@/lib/paper/store";
import { getAccount } from "@/lib/auth/users";
import { summary } from "@/lib/paper/format";

// 관리자 현황: 모든 모의 계좌 (주인 이름·평가금액·보유·대기 주문·판 종목) — 저장된 그대로(정산은 하지 않음)
export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
  const list = await listPaperAccounts();
  const accounts = await Promise.all(
    list.map(async ({ owner, account: a }) => {
      const s = summary(a);
      return {
        name: (await getAccount(owner).catch(() => null))?.name ?? owner,
        settled: a.settled,
        createdAt: a.createdAt,
        total: s.total,
        retPct: Math.round(s.ret * 100) / 100,
        cash: a.cash,
        holdings: a.holdings.map((h) => ({ name: h.name, qty: h.qty, avg: Math.round(h.avg), lastClose: h.lastClose, pct: Math.round((h.lastClose / h.avg - 1) * 10000) / 100, since: h.since, sl: h.sl, tp: h.tp })),
        pending: a.orders.filter((o) => o.status === "pending").map((o) => ({ side: o.side, name: o.name, qty: o.qty, amount: o.amount, all: o.all, dd: o.dd })),
        trades: a.trades.length,
        sold: (a.sold ?? []).map((x) => ({ name: x.name, dd: x.dd, price: x.price, pnlPct: x.pnlPct })),
      };
    })
  );
  return NextResponse.json({ count: accounts.length, accounts }, { headers: { "Cache-Control": "no-store" } });
}
