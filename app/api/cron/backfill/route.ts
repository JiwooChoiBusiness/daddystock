import { NextRequest, NextResponse } from "next/server";
import { fetchKrxDaily } from "@/lib/krx/openapi";
import { KrxPortalSession } from "@/lib/krx/dataPortal";
import { saveFlowSnapshot, saveSnapshot } from "@/lib/krx/snapshot";

// 과거 데이터 채우기 (Bearer CRON_SECRET, 수동). ?kind=prices|flows&dates=YYYYMMDD,YYYYMMDD,...
// prices: KRX 공식 API (시가·고가·저가·거래량·시가총액 포함) / flows: 정보데이터시스템. 60초 안에 끝나게 몇 날씩 나눠 호출.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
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
  } else {
    return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });
  }
  return NextResponse.json({ ok: true, kind, done });
}
