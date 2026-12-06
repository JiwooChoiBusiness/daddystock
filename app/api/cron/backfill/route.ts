import { NextRequest, NextResponse } from "next/server";
import { fetchKrxDaily } from "@/lib/krx/openapi";
import { KrxPortalSession } from "@/lib/krx/dataPortal";
import { flowDates, indexDates, priceDates, saveFlowSnapshot, saveIndexSnapshot, saveSnapshot, saveStockMeta } from "@/lib/krx/snapshot";

// 과거 데이터 채우기 (Bearer CRON_SECRET, 수동). ?kind=prices|flows|index|meta&dates=YYYYMMDD,YYYYMMDD,...  ?kind=status: 저장된 날짜 목록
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
  } else if (kind === "status") {
    const [p, f, i] = await Promise.all([priceDates(), flowDates(), indexDates()]);
    return NextResponse.json({ ok: true, prices: p, flows: f, index: i });
  } else {
    return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });
  }
  return NextResponse.json({ ok: true, kind, done });
}
