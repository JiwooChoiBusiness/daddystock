import { NextRequest, NextResponse } from "next/server";
import { fetchKrxDaily, krxConfigured } from "@/lib/krx/openapi";
import { loadSnapshot, saveSnapshot } from "@/lib/krx/snapshot";
import { previousKrxTradingDay } from "@/lib/market/krxCalendar";
import { isAdmin } from "@/lib/admin/auth";

// 아침 공식 데이터 맞추기 (Vercel Cron 평일 08시대, Bearer CRON_SECRET 또는 관리자 로그인). 알림은 보내지 않음.
// KRX 공식 API는 D일 데이터를 D+1 영업일 08시에 공개한다 → 전 거래일 저녁에 정보데이터시스템·야후로 받아 둔 값을
// 공식 값(종가·거래량·거래대금 등 전 필드)으로 덮어쓰고, 달라진 게 있으면 그날 ML·종목 지표를 다시 계산한다.
// ?d=YYYYMMDD: 특정 날짜 (수동). ?retry=1: 09시대 재시도 — 08시대에 공식 데이터 공개 전이라 못 바꾼 날만 (12/9·12/10분이 그렇게 빠졌음)
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || !(await isAdmin(req))) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  if (!krxConfigured()) return NextResponse.json({ error: { code: "NOT_CONFIGURED" } }, { status: 503 });
  const d = req.nextUrl.searchParams.get("d");
  const basDd = d && /^\d{8}$/.test(d) ? d : previousKrxTradingDay().replace(/-/g, "");
  if (req.nextUrl.searchParams.get("retry") === "1" && !d && (await loadSnapshot(basDd))?.source === "openapi") {
    return NextResponse.json({ ok: true, basDd, skipped: "already-official" });
  }

  const [k, q] = await Promise.all([fetchKrxDaily("KOSPI", basDd), fetchKrxDaily("KOSDAQ", basDd)]);
  const rows = [...k, ...q];
  if (rows.length === 0) return NextResponse.json({ ok: false, basDd, notReady: true }, { status: 202 }); // 아직 공개 전

  const before = await loadSnapshot(basDd);
  const old = new Map((before?.rows ?? []).map((r) => [r.code, r]));
  let closeDiff = 0;
  let volumeDiff = 0;
  const samples: string[] = [];
  for (const r of rows) {
    const o = old.get(r.code);
    if (!o) continue;
    if (o.close !== r.close) {
      closeDiff++;
      if (samples.length < 5) samples.push(`${r.name} ${o.close}→${r.close}`);
    }
    if ((o.volume ?? 0) !== (r.volume ?? 0)) volumeDiff++;
  }
  await saveSnapshot({ basDd, rows, savedAt: Date.now(), source: "openapi", final: true });

  // 달라진 게 있으면(또는 처음 저장이면) 그날 기준 ML·종목 지표 다시 계산
  let ml: unknown = "skipped";
  if (!before || closeDiff > 0 || volumeDiff > 0) {
    try {
      const r = await fetch(`${req.nextUrl.origin}/api/cron/ml?d=${basDd}`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, cache: "no-store", signal: AbortSignal.timeout(40_000) });
      ml = r.status;
    } catch (e) {
      ml = (e as Error).message;
    }
  }
  return NextResponse.json({ ok: true, basDd, rows: rows.length, previousSource: before?.source ?? null, closeDiff, volumeDiff, samples, ml });
}

// Vercel Cron은 GET으로 호출한다
export const GET = POST;
