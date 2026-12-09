import { NextRequest, NextResponse } from "next/server";
import { fetchKrxDaily } from "@/lib/krx/openapi";
import { KrxPortalSession } from "@/lib/krx/dataPortal";
import type { FlowSnapshot } from "@/lib/krx/flows";
import { refreshCorpCodes } from "@/lib/dart/disclosures";
import { storageStats } from "@/lib/server/objectStore";
import { flowDates, indexDates, priceDates, saveFlowSnapshot, saveIndexSnapshot, saveSnapshot, saveStockMeta } from "@/lib/krx/snapshot";

// 과거 데이터 채우기 (Bearer CRON_SECRET, 수동). ?kind=prices|flows|index|meta&dates=YYYYMMDD,YYYYMMDD,...  ?kind=status: 저장된 날짜 목록
// ?kind=storage: 저장소 용량 점검 (폴더별 키 수·크기)
// ?kind=dart: DART 고유번호 표 새로 받기 (공시 도구용, 보통은 ML 크론이 주 1회)
// ?kind=upload-flows: 본문 { snapshots: [{ basDd, rows }] } 를 그대로 저장 (서버 KRX 로그인이 막혔을 때 관리자 PC에서 받아 올림)
// prices: KRX 공식 API (시가·고가·저가·거래량·시가총액 포함) / flows: 정보데이터시스템. 60초 안에 끝나게 몇 날씩 나눠 호출.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    return await run(req);
  } catch (e) {
    console.error("[backfill]", e);
    return NextResponse.json({ ok: false, error: String((e as Error).message ?? e).slice(0, 300) }, { status: 500 });
  }
}

async function run(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  const kind = req.nextUrl.searchParams.get("kind");
  const dates = (req.nextUrl.searchParams.get("dates") ?? "").split(",").filter((d) => /^\d{8}$/.test(d)).slice(0, 15);
  const done: Record<string, number> = {};
  if (kind === "prices") {
    await Promise.all(
      dates.map(async (dd) => {
        const [k, q] = await Promise.all([fetchKrxDaily("KOSPI", dd), fetchKrxDaily("KOSDAQ", dd)]);
        const rows = [...k, ...q];
        if (rows.length) await saveSnapshot({ basDd: dd, rows, savedAt: Date.now(), source: "openapi" });
        done[dd] = rows.length;
      })
    );
  } else if (kind === "flows") {
    const s = await KrxPortalSession.login();
    for (const dd of dates) {
      const rows = await s.dailyFlows(dd);
      if (rows.length) await saveFlowSnapshot({ basDd: dd, rows, savedAt: Date.now() });
      done[dd] = rows.length;
    }
  } else if (kind === "index") {
    const s = await KrxPortalSession.login();
    for (const dd of dates) {
      const rows = await s.indices(dd);
      if (rows.length) await saveIndexSnapshot({ basDd: dd, rows, savedAt: Date.now() });
      done[dd] = rows.length;
    }
  } else if (kind === "meta") {
    const s = await KrxPortalSession.login();
    const dd = dates[0];
    if (dd) {
      const rows = await s.stockMeta(dd);
      if (Object.keys(rows).length) await saveStockMeta({ basDd: dd, rows, savedAt: Date.now() });
      done[dd] = Object.keys(rows).length;
    }
  } else if (kind === "upload-flows") {
    // 서버의 KRX 로그인이 잠시 막혔을 때: 다른 곳(관리자 PC)에서 받은 수급을 그대로 저장
    const body = (await req.json().catch(() => ({}))) as { snapshots?: { basDd?: unknown; rows?: unknown }[] };
    for (const snap of (body.snapshots ?? []).slice(0, 15)) {
      const dd = typeof snap.basDd === "string" && /^\d{8}$/.test(snap.basDd) ? snap.basDd : null;
      const rows = Array.isArray(snap.rows) ? (snap.rows as FlowSnapshot["rows"]).filter((r) => r && typeof r.code === "string" && /^[0-9A-Z]{6}$/.test(r.code)) : [];
      if (dd && rows.length) await saveFlowSnapshot({ basDd: dd, rows, savedAt: Date.now() });
      if (dd) done[dd] = rows.length;
    }
  } else if (kind === "dart") {
    const t0 = Date.now();
    return NextResponse.json({ ok: true, kind, corpCodes: await refreshCorpCodes(55_000), ms: Date.now() - t0 });
  } else if (kind === "storage") {
    // 저장소 용량 점검 (Upstash 무료 한도 256MB)
    return NextResponse.json({ ok: true, kind, ...(await storageStats()) });
  } else if (kind === "status") {
    const [p, f, i] = await Promise.all([priceDates(), flowDates(), indexDates()]);
    return NextResponse.json({ ok: true, prices: p, flows: f, index: i });
  } else {
    return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });
  }
  return NextResponse.json({ ok: true, kind, done });
}
