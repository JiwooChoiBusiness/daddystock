import { NextRequest, NextResponse } from "next/server";
import { currentAccount, isAdminRequest } from "@/lib/auth/current";
import { getAccount } from "@/lib/auth/users";
import { hitCounter, storeEnabled } from "@/lib/server/objectStore";
import { isSyncKey, mergeData, sanitizeValue, SYNC_KEYS, type SyncData } from "@/lib/userdata/schema";
import { backupUserData, loadUserData, readBackups, saveUserValue } from "@/lib/userdata/store";

// 내 관심종목·진입가·화면 설정·종목별 필터 (로그인한 본인 것만).
// GET: 불러오기 / PUT {key, value}: 하나 저장 / POST {local}: 첫 로그인 — 이 기기 값과 계정 값을 합쳐 저장(합치기 전 백업)
// 관리자(Bearer CRON_SECRET): GET ?account=<id>&backup=1 — 백업 보기
const NO_STORE = { "Cache-Control": "no-store" };
const unauthorized = () => NextResponse.json({ error: { code: "LOGIN_REQUIRED", message: "로그인이 필요해요" } }, { status: 401, headers: NO_STORE });

async function writeLimited(id: string) {
  if (!storeEnabled()) return false;
  const hour = new Date().toISOString().slice(0, 13);
  return (await hitCounter(`rl:userdata:${id}:${hour}`, 3600)) > 600;
}

export async function GET(req: NextRequest) {
  if (isAdminRequest(req)) {
    const id = req.nextUrl.searchParams.get("account") ?? "";
    if (!(await getAccount(id))) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
    if (req.nextUrl.searchParams.get("backup") === "1") return NextResponse.json({ backups: await readBackups(id) }, { headers: NO_STORE });
    return NextResponse.json(await loadUserData(id), { headers: NO_STORE });
  }
  const a = await currentAccount(req);
  if (!a) return unauthorized();
  return NextResponse.json(await loadUserData(a.id), { headers: NO_STORE });
}

export async function PUT(req: NextRequest) {
  const a = await currentAccount(req);
  if (!a) return unauthorized();
  if (await writeLimited(a.id)) return NextResponse.json({ error: { code: "TOO_MANY" } }, { status: 429 });
  const body = (await req.json().catch(() => ({}))) as { key?: unknown; value?: unknown };
  if (!isSyncKey(body.key)) return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });
  const value = sanitizeValue(body.key, body.value);
  if (value == null) return NextResponse.json({ error: { code: "BAD_VALUE" } }, { status: 400 });
  const at = await saveUserValue(a.id, body.key, value);
  return NextResponse.json({ ok: true, key: body.key, at }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const a = await currentAccount(req);
  if (!a) return unauthorized();
  if (await writeLimited(a.id)) return NextResponse.json({ error: { code: "TOO_MANY" } }, { status: 429 });
  const body = (await req.json().catch(() => ({}))) as { local?: unknown };
  const raw = body.local && typeof body.local === "object" ? (body.local as Record<string, unknown>) : {};
  const local: SyncData = {};
  for (const k of SYNC_KEYS) if (raw[k] != null) local[k] = raw[k];

  const server = await loadUserData(a.id);
  if (Object.keys(local).length || Object.keys(server.data).length) {
    await backupUserData(a.id, { reason: "first-login-merge", server: server.data, local });
  }
  const merged = mergeData(server.data, local);
  const at: Record<string, number> = {};
  for (const k of SYNC_KEYS) {
    if (merged[k] === undefined) continue;
    // 바뀐 것만 저장
    if (JSON.stringify(merged[k]) !== JSON.stringify(server.data[k])) at[k] = await saveUserValue(a.id, k, merged[k]);
    else if (server.at[k]) at[k] = server.at[k]!;
  }
  return NextResponse.json({ data: merged, at }, { headers: NO_STORE });
}
