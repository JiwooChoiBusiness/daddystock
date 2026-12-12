import { NextRequest, NextResponse } from "next/server";
import { plogWho, writePLog } from "@/lib/paper/plog";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { newPaperId, resetPaper, updatePaper, loadPaper } from "@/lib/paper/store";
import { cancelOrder, placeOrder, reservedCash } from "@/lib/paper/engine";
import { latestRows, refOf } from "@/lib/lab/data";
import { orderFillDate } from "@/lib/market/krxCalendar";

// 모의 계좌 주문: POST {side, code, amount?|qty?|all?, sl?, tp?} 넣기 (체결은 다음 개장일 시가, 저녁 정산) / DELETE ?id= 대기 주문 취소
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const bad = (message: string) => NextResponse.json({ error: { code: "BAD_ORDER", message } }, { status: 400, headers: NO_STORE });

export async function POST(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const side = b.side === "buy" || b.side === "sell" ? b.side : null;
  const code = typeof b.code === "string" && /^[0-9A-Z]{6}$/.test(b.code) ? b.code : null;
  if (!side || !code) return bad("주문 내용이 비었어요");
  const rows = await latestRows();
  const ref = refOf(rows, code);
  const lastPrice = rows.find((r) => r.code === code)?.close ?? 0;
  if (!ref || !(lastPrice > 0)) return bad("그 종목 시세를 찾지 못했어요");
  if (!(await loadPaper(a.id))) {
    await resetPaper(a.id); // 처음 주문이면 계좌부터 (가상 1억)
    await writePLog({ at: Date.now(), who: plogWho(a, req), kind: "start", note: "첫 주문으로 시작" });
  }
  const dd = orderFillDate().replace(/-/g, "");
  const price = new Map(rows.map((r) => [r.code, r.close]));
  try {
    const { account, result } = await updatePaper(a.id, (acct) => {
      const o = placeOrder(acct, { side, ...ref, qty: num(b.qty), amount: num(b.amount), all: b.all === true, sl: num(b.sl), tp: num(b.tp) }, { id: newPaperId("o"), now: Date.now(), dd, lastPrice, priceOf: (c) => price.get(c) });
      acct.orders.unshift(o);
      return o;
    });
    console.info(`[paper] order ${a.id} ${side} ${code} ${result.amount ?? result.qty ?? "all"} → ${dd}`);
    await writePLog({ at: Date.now(), who: plogWho(a, req), kind: "order", code, stock: ref.name, side, qty: result.qty, amount: result.amount, all: result.all, dd, sl: result.sl, tp: result.tp });
    const free = Math.max(0, Math.round(account.cash - reservedCash(account, (c) => price.get(c))));
    return NextResponse.json({ account, order: result, free, fillDate: orderFillDate() }, { headers: NO_STORE });
  } catch (e) {
    return bad((e as Error).message);
  }
}

export async function DELETE(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  try {
    const { account, result: o } = await updatePaper(a.id, (acct) => {
      const o = acct.orders.find((x) => x.id === id);
      cancelOrder(acct, id);
      return o;
    });
    if (o) await writePLog({ at: Date.now(), who: plogWho(a, req), kind: "cancel", code: o.code, stock: o.name, side: o.side });
    return NextResponse.json({ account }, { headers: NO_STORE });
  } catch (e) {
    return bad((e as Error).message);
  }
}
