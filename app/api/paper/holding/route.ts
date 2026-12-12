import { NextRequest, NextResponse } from "next/server";
import { plogWho, writePLog } from "@/lib/paper/plog";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { updatePaper } from "@/lib/paper/store";
import { setStops } from "@/lib/paper/engine";

// 모의 계좌 보유 종목: PATCH {code, sl, tp} 자동 손절·익절 % (null = 끄기). 저녁 정산 때 장중 고가·저가로 판정
export async function PATCH(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as { code?: unknown; sl?: unknown; tp?: unknown };
  const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
  if (typeof b.code !== "string") return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400, headers: NO_STORE });
  try {
    const { account } = await updatePaper(a.id, (acct) => setStops(acct, b.code as string, pct(b.sl), pct(b.tp)));
    const h = account.holdings.find((x) => x.code === b.code);
    await writePLog({ at: Date.now(), who: plogWho(a, req), kind: "stops", code: b.code, stock: h?.name ?? b.code, sl: pct(b.sl), tp: pct(b.tp) });
    return NextResponse.json({ account }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: (e as Error).message } }, { status: 400, headers: NO_STORE });
  }
}
