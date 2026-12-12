import { NextRequest, NextResponse } from "next/server";
import { plogWho, writePLog } from "@/lib/paper/plog";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { loadPaper, resetPaper } from "@/lib/paper/store";
import { reservedCash } from "@/lib/paper/engine";
import { orderFillDate } from "@/lib/market/krxCalendar";

// 모의 계좌: GET 내 계좌 (빠진 날까지 정산해서) / POST {action:"reset"} 새로 시작·처음부터 다시 (가상 1억)
export async function GET(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const account = await loadPaper(a.id);
  if (!account) return NextResponse.json({ account: null, fillDate: orderFillDate() }, { headers: NO_STORE });
  const last = new Map(account.holdings.map((h) => [h.code, h.lastClose]));
  const free = Math.max(0, Math.round(account.cash - reservedCash(account, (c) => last.get(c))));
  return NextResponse.json({ account, free, fillDate: orderFillDate() }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as { action?: unknown };
  if (b.action !== "reset") return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400, headers: NO_STORE });
  const account = await resetPaper(a.id);
  console.info(`[paper] reset ${a.id}`);
  await writePLog({ at: Date.now(), who: plogWho(a, req), kind: "start" });
  return NextResponse.json({ account, free: account.cash, fillDate: orderFillDate() }, { headers: NO_STORE });
}
