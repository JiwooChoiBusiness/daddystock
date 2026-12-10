import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { latestRows, searchRows } from "@/lib/lab/data";

// 실험실 종목 찾기 (이름·코드)
export async function GET(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const q = req.nextUrl.searchParams.get("q") ?? "";
  return NextResponse.json({ items: searchRows(await latestRows(), q) }, { headers: NO_STORE });
}
