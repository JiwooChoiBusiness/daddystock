import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportUser } from "@/lib/report/access";
import { DATA_TOOLS, runDataTool, sourceLabel, typesOf } from "@/lib/report/data";
import { listReports, listWorkspaces, newReport, saveReport } from "@/lib/report/store";
import { DEFAULT_TITLE, MAX_SOURCES } from "@/lib/report/types";

export const maxDuration = 60;

// 내 대시보드 목록(+워크스페이스) / 새 대시보드: {title?, ws?, seed?: {tool, args}} — seed 는 데이터 비서가 찾은 조회 (그 데이터를 담아 만듦)
export async function GET(req: NextRequest) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  const [items, workspaces] = await Promise.all([listReports(a.id), listWorkspaces(a.id)]);
  return NextResponse.json({ items, workspaces }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  const body = (await req.json().catch(() => ({}))) as { title?: unknown; ws?: unknown; seed?: { tool?: unknown; args?: unknown } };
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : DEFAULT_TITLE;
  const doc = newReport(a.id, title);
  if (typeof body.ws === "string" && body.ws.trim() && (await listWorkspaces(a.id)).includes(body.ws.trim())) doc.ws = body.ws.trim();
  const tool = typeof body.seed?.tool === "string" ? body.seed.tool : "";
  if (tool) {
    if (!DATA_TOOLS.has(tool)) return NextResponse.json({ error: { code: "BAD_TOOL", message: "알 수 없는 조회예요" } }, { status: 400, headers: NO_STORE });
    const args = body.seed?.args && typeof body.seed.args === "object" ? (body.seed.args as Record<string, unknown>) : {};
    try {
      const r = await runDataTool(tool, args);
      for (const t of r.tables.slice(0, MAX_SOURCES)) {
        doc.state.sources.push({
          id: `s${doc.state.sources.length + 1}`,
          label: sourceLabel(tool, t.part, r.subject, r.tables.length > 1, args),
          tool,
          args,
          part: t.part,
          columns: t.columns,
          rows: t.rows,
          types: typesOf(t.columns, t.rows),
          fetchedAt: new Date().toISOString(),
          basDd: r.basDd,
        });
      }
    } catch (e) {
      return NextResponse.json({ error: { code: "SEED_FAILED", message: (e as Error).message } }, { status: 400, headers: NO_STORE });
    }
  }
  await saveReport(doc);
  return NextResponse.json({ id: doc.id }, { headers: NO_STORE });
}
