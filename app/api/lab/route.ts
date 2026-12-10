import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { deleteStrategy, listLab, newId, saveStrategy, type Strategy } from "@/lib/lab/store";
import { latestRows, refOf } from "@/lib/lab/data";
import { llogWho, writeLLog } from "@/lib/lab/llog";

// 실험실: GET 내 전략 목록 / POST {code?} 새 전략 (처음 보는 종목 기본 삼성전자) — 실험실 기록에 남김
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
  // 대화 없이 1시간 넘게 둔 빈 전략은 정리
  const stale = (await listLab(a.id)).filter((x) => x.n === 0 && !x.tried && now - x.updated > 3600_000).slice(0, 5);
  for (const x of stale) await deleteStrategy(a.id, x.id);
  await saveStrategy(a.id, s);
  await writeLLog({ at: now, who: llogWho(a, req), kind: "new", strategy: { id: s.id, title: s.title }, stock: { code: s.code, name: s.name }, ms: Date.now() - now });
  return NextResponse.json({ id: s.id }, { headers: NO_STORE });
}
