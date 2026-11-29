import { NextRequest, NextResponse } from "next/server";
import { collectFlows } from "@/lib/krx/collectFlows";
import { portalConfigured } from "@/lib/krx/dataPortal";
import { MAX_STREAK } from "@/lib/krx/movers";
import { loadRecentSnapshots } from "@/lib/krx/snapshot";

// 투자자별 순매수 수동 수집·백필 (Bearer CRON_SECRET). 평소엔 아침 배치(/api/cron/morning)가 함께 수집한다.
// 저장된 시세 스냅샷과 같은 날짜들(최근 5거래일, ?d=로 기준일 지정)을 채운다.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  if (!portalConfigured()) return NextResponse.json({ error: { code: "NOT_CONFIGURED" } }, { status: 503 });
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  const dates = (await loadRecentSnapshots(MAX_STREAK, d)).map((s) => s.basDd);
  if (dates.length === 0) return NextResponse.json({ error: { code: "NO_PRICE_SNAPSHOTS" } }, { status: 404 });
  try {
    return NextResponse.json({ ok: true, ...(await collectFlows(dates, true)) });
  } catch (e) {
    return NextResponse.json({ error: { code: "KRX_PORTAL_ERROR", message: (e as Error).message } }, { status: 502 });
  }
}
