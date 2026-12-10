import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { listLab, newId, saveStrategy, type Strategy } from "@/lib/lab/store";
import { latestRows, refOf } from "@/lib/lab/data";

// 실험실: GET 내 전략 목록 / POST {code?} 새 전략 (처음 보는 종목 기본 삼성전자)
export async function GET(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  return NextResponse.json({ items: await listLab(a.id) }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as { code?: unknown };
  const rows = await latestRows();
  const ref = refOf(rows, typeof b.code === "string" ? b.code : "005930") ?? refOf(rows, "005930") ?? { code: "005930", name: "삼성전자", market: "KOSPI" as const };
  const now = Date.now();
  const s: Strategy = { id: newId("s"), title: "새 전략", created: now, updated: now, ...ref, versions: [], chat: [], tried: [], runs: [] };
  await saveStrategy(a.id, s);
  return NextResponse.json({ id: s.id }, { headers: NO_STORE });
}
