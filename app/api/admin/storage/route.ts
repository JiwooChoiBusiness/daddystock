import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { storeEnabled, storageStats } from "@/lib/server/objectStore";

// 관리자 점검 (읽기만): 저장소 용량 — 폴더(키 앞부분)별 키 수·크기 + 전체. 무료 한도 256MB.
// 크론 비밀값 없이 관리자 로그인으로 볼 수 있게 (같은 내용: POST /api/cron/backfill?kind=storage)
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
  if (!storeEnabled()) return NextResponse.json({ error: { code: "NO_STORE" } }, { status: 503 });
  const s = await storageStats();
  const mb = (b: number) => Math.round((b / 1024 / 1024) * 10) / 10;
  const byPrefix = Object.entries(s.byPrefix)
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .map(([prefix, v]) => ({ prefix, keys: v.keys, mb: mb(v.bytes) }));
  return NextResponse.json({ keys: s.keys, mb: mb(s.bytes), limitMb: 256, info: s.info, byPrefix }, { headers: { "Cache-Control": "no-store" } });
}
