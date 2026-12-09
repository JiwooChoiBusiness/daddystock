import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportUser } from "@/lib/report/access";
import { listReports, newReport, saveReport } from "@/lib/report/store";
import { DEFAULT_TITLE } from "@/lib/report/types";

// 내 대시보드 목록 / 새 대시보드 (빈 것)
export async function GET(req: NextRequest) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  return NextResponse.json({ items: await listReports(a.id) }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  const body = (await req.json().catch(() => ({}))) as { title?: unknown };
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : DEFAULT_TITLE;
  const doc = newReport(a.id, title);
  await saveReport(doc);
  return NextResponse.json({ id: doc.id }, { headers: NO_STORE });
}
