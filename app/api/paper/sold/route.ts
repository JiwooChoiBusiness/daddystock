import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { updatePaper } from "@/lib/paper/store";
import { removeSold } from "@/lib/paper/engine";

// 모의 계좌 '판 종목' 목록에서 지우기: DELETE ?code= (거래 내역·손익은 그대로)
export async function DELETE(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const code = req.nextUrl.searchParams.get("code") ?? "";
  try {
    const { account } = await updatePaper(a.id, (acct) => removeSold(acct, code));
    return NextResponse.json({ account }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: (e as Error).message } }, { status: 400, headers: NO_STORE });
  }
}
