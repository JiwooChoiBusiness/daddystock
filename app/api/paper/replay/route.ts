import { NextRequest, NextResponse } from "next/server";
import { plogWho, writePLog } from "@/lib/paper/plog";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { isAdmin } from "@/lib/admin/auth";
import { replayPaper, newPaperId } from "@/lib/paper/store";
import { latestRows, refOf } from "@/lib/lab/data";
import type { Order } from "@/lib/paper/engine";

// 관리자 예시·시험용 (내 계좌만): POST {from: YYYYMMDD, orders: [{side, code, qty?|amount?|all?, dd: YYYYMMDD}]}
// from 마감 기준 가상 1억에서 시작해, 주문을 그 날짜 시가로 넣고 실제 저장된 시세로 하루씩 다시 정산한다. 지금 계좌는 덮어씀
export async function POST(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403, headers: NO_STORE });
  const b = (await req.json().catch(() => ({}))) as { from?: unknown; orders?: unknown };
  const dd = (v: unknown) => (typeof v === "string" && /^\d{8}$/.test(v) ? v : null);
  const from = dd(b.from);
  if (!from || !Array.isArray(b.orders) || b.orders.length > 50) return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400, headers: NO_STORE });
  const rows = await latestRows();
  const orders: Order[] = [];
  for (const [i, raw] of (b.orders as Record<string, unknown>[]).entries()) {
    const ref = typeof raw.code === "string" ? refOf(rows, raw.code) : null;
    const when = dd(raw.dd);
    const side = raw.side === "buy" || raw.side === "sell" ? raw.side : null;
    if (!ref || !when || !side || when <= from) return NextResponse.json({ error: { code: "BAD_ORDER", message: `${i + 1}번째 주문이 이상해요` } }, { status: 400, headers: NO_STORE });
    const num = (v: unknown) => (typeof v === "number" && v > 0 ? v : undefined);
    orders.push({ id: newPaperId("o"), side, ...ref, qty: num(raw.qty), amount: num(raw.amount), all: raw.all === true || undefined, placedAt: Date.now() + i, dd: when, status: "pending" });
  }
  const account = await replayPaper(a.id, from, orders);
  console.info(`[paper] replay ${a.id} from ${from} orders=${orders.length}`);
  await writePLog({ at: Date.now(), who: plogWho(a, req), kind: "start", note: `관리자 예시: ${from} 마감부터 지난 날짜 주문 ${orders.length}개로 다시 계산` });
  return NextResponse.json({ account }, { headers: NO_STORE });
}
