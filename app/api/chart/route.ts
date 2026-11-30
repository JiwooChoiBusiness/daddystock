import { NextRequest, NextResponse } from "next/server";
import { fetchChart } from "@/lib/yahoo/chart";
import { YahooError } from "@/lib/yahoo/client";
import { INTERVAL_SPECS, isInterval } from "@/lib/yahoo/limits";
import { overlayKrxDaily } from "@/lib/krx/chartOverlay";

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol");
  const interval = req.nextUrl.searchParams.get("interval") ?? "1d";

  if (!symbol || !/^[A-Za-z0-9.^=-]{1,20}$/.test(symbol)) {
    return jsonError(400, "INVALID_PARAMS", "symbol이 올바르지 않아요");
  }
  if (!isInterval(interval)) {
    return jsonError(400, "INVALID_PARAMS", `지원하지 않는 주기예요: ${interval}`);
  }

  try {
    const raw = await fetchChart(symbol, interval);
    // 일봉: 야후 국내 시세가 늦을 때 KRX 마감 데이터로 최신 봉·현재가 보정
    const data = interval === "1d" ? await overlayKrxDaily(raw, symbol) : raw;
    const ttl = INTERVAL_SPECS[interval].ttlSeconds;
    return NextResponse.json(data, {
      headers: {
        // Vercel 엣지 캐시 — 무료 티어 방어의 핵심 (function 실행 자체를 생략)
        "Cache-Control": `public, s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}`,
      },
    });
  } catch (e) {
    if (e instanceof YahooError) {
      if (e.status === 404) return jsonError(404, "SYMBOL_NOT_FOUND", "종목 정보를 찾을 수 없어요");
      if (e.status === 429) return jsonError(429, "RATE_LIMITED", "요청이 많아요. 잠시 후 다시 시도해 주세요");
      return jsonError(502, "UPSTREAM_ERROR", "차트 데이터를 불러오지 못했어요");
    }
    return jsonError(502, "UPSTREAM_ERROR", "차트 데이터를 불러오지 못했어요");
  }
}

function jsonError(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}
