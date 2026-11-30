import { NextRequest, NextResponse } from "next/server";
import { krxConfigured, KrxApiError } from "@/lib/krx/openapi";
import { MAX_STREAK } from "@/lib/krx/movers";
import { collectDays, NotReady } from "@/lib/krx/collectPrices";

// KRX 시세 스냅샷 수동 수집·재수집 (Bearer CRON_SECRET). 평소엔 아침 배치가 수집한다.
// ?refresh=1: 이미 저장된 날도 다시 받아 덮어씀 (필드 추가 후 갱신용)
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  if (!krxConfigured()) return NextResponse.json({ error: { code: "NOT_CONFIGURED" } }, { status: 503 });
  try {
    const days = await collectDays(MAX_STREAK, true, req.nextUrl.searchParams.get("refresh") === "1");
    return NextResponse.json({ ok: true, days: days.map((d) => ({ basDd: d.basDd, rows: d.rows.length, hasOpen: d.rows.some((r) => r.open != null) })) });
  } catch (e) {
    if (e instanceof NotReady) return NextResponse.json({ ok: false, notReady: true }, { status: 202 });
    const status = e instanceof KrxApiError ? e.status : 502;
    return NextResponse.json({ error: { code: "KRX_ERROR", status, message: (e as Error).message } }, { status: 502 });
  }
}
