import { NextRequest, NextResponse } from "next/server";
import { siteOrigin } from "@/lib/server/siteOrigin";
import { KrxPortalSession } from "@/lib/krx/dataPortal";
import { diffPrices, fetchOfficialDay, portalSettled } from "@/lib/krx/official";
import { loadFlowSnapshot, loadSnapshot, saveSnapshot } from "@/lib/krx/snapshot";
import { previousKrxTradingDay } from "@/lib/market/krxCalendar";
import { isAdmin } from "@/lib/admin/auth";

// 아침 공식 데이터 맞추기 (Vercel Cron 평일 08시대, Bearer CRON_SECRET 또는 관리자 로그인). 알림은 보내지 않음.
// KRX 공식 API는 D일 데이터를 D+1 영업일 08시에 공개한다 → 전 거래일 저녁에 정보데이터시스템·야후로 받아 둔 값을
// 공식 값(종가·거래량·거래대금 등 전 필드)으로 덮어쓰고, 달라진 게 있으면 그날 ML·종목 지표를 다시 계산한다.
// ?d=YYYYMMDD: 특정 날짜 (수동). ?retry=1: 09시대 재시도 — 08시대에 공식 데이터 공개 전이라 못 바꾼 날만 (12/9·12/10분이 그렇게 빠졌음)
// 공식 API가 안 되면(2027-01-29 종료 예정) 로그인 없는 통계 화면 값으로 대신한다 (lib/krx/official.ts).
// ?dry=1: 저장하지 않고, 통계 화면이 열리는지와 저장된 값과 얼마나 다른지만 확인
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || !(await isAdmin(req))) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  const d = req.nextUrl.searchParams.get("d");
  const basDd = d && /^\d{8}$/.test(d) ? d : previousKrxTradingDay().replace(/-/g, "");
  const retry = req.nextUrl.searchParams.get("retry") === "1";
  if (req.nextUrl.searchParams.get("dry") === "1") {
    try {
      const s = await KrxPortalSession.open();
      const [rows, flows, indices, saved, savedFlows] = await Promise.all([s.dailyPrices(basDd), s.dailyFlows(basDd), s.indices(basDd), loadSnapshot(basDd), loadFlowSnapshot(basDd)]);
      // 수급: 외국인·기관 금액이 다른 종목 수, 그중 순매수↔순매도가 뒤집힌 종목 수(1억 이상)
      const old = new Map((savedFlows?.rows ?? []).map((r) => [`${r.market}:${r.code}`, r]));
      const pairs = flows.flatMap((r) => (["foreign", "institution"] as const).map((k) => [old.get(`${r.market}:${r.code}`)?.[k]?.[0] ?? 0, r[k]?.[0] ?? 0]));
      const flowDiff = pairs.filter(([a, b]) => a !== b).length;
      const flowFlip = pairs.filter(([a, b]) => a * b < 0 && Math.max(Math.abs(a), Math.abs(b)) >= 1e8).length;
      return NextResponse.json({ ok: rows.length > 0, dry: true, basDd, rows: rows.length, flows: flows.length, indices: indices.length, savedSource: saved?.source ?? null, ...diffPrices(saved?.rows ?? [], rows), flowPairs: pairs.length, flowDiff, flowFlip });
    } catch (e) {
      return NextResponse.json({ ok: false, dry: true, basDd, error: (e as Error).message }, { status: 502 });
    }
  }
  if (retry && !d && (await loadSnapshot(basDd))?.source === "openapi") {
    return NextResponse.json({ ok: true, basDd, skipped: "already-official" });
  }

  // 첫 시도(08시대)에 공식 API가 아직 비어 있으면 09시대 재시도까지 기다린다
  const { rows, source } = await fetchOfficialDay(basDd, { patient: !retry && !d });
  if (rows.length === 0) return NextResponse.json({ ok: false, basDd, notReady: true }, { status: 202 }); // 아직 공개 전

  const before = await loadSnapshot(basDd);
  const diff = diffPrices(before?.rows ?? [], rows);
  const { closeDiff, volumeDiff, samples } = diff;
  if (source === "portal" && !portalSettled(diff)) {
    return NextResponse.json({ ok: false, basDd, source, notSettled: true, ...diff }, { status: 202 });
  }
  await saveSnapshot({ basDd, rows, savedAt: Date.now(), source, final: true });

  // 달라진 게 있으면(또는 처음 저장이면) 그날 기준 ML·종목 지표 다시 계산
  let ml: unknown = "skipped";
  if (!before || closeDiff > 0 || volumeDiff > 0) {
    try {
      const r = await fetch(`${siteOrigin(req)}/api/cron/ml?d=${basDd}`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, cache: "no-store", signal: AbortSignal.timeout(40_000) });
      ml = r.status;
    } catch (e) {
      ml = (e as Error).message;
    }
  }
  return NextResponse.json({ ok: true, basDd, rows: rows.length, source, previousSource: before?.source ?? null, closeDiff, volumeDiff, samples, ml });
}

// Vercel Cron은 GET으로 호출한다
export const GET = POST;
