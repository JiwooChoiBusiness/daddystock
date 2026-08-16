import type { Candle, ChartResponse, Interval } from "@/lib/types";
import { yahooFetch, YahooError } from "./client";
import { INTERVAL_SPECS } from "./limits";

interface YahooChartResponse {
  chart: {
    result:
      | {
          meta: {
            symbol: string;
            currency: string;
            fullExchangeName?: string;
            exchangeName?: string;
            gmtoffset: number;
            regularMarketPrice: number;
            regularMarketTime: number;
            longName?: string;
            shortName?: string;
          };
          timestamp?: number[];
          indicators: {
            quote: {
              open: (number | null)[];
              high: (number | null)[];
              low: (number | null)[];
              close: (number | null)[];
              volume: (number | null)[];
            }[];
          };
        }[]
      | null;
    error: { code: string; description: string } | null;
  };
}

export async function fetchChart(symbol: string, interval: Interval): Promise<ChartResponse> {
  const spec = INTERVAL_SPECS[interval];
  const params: Record<string, string> = {
    interval,
    includePrePost: "false",
    events: "",
  };
  if (spec.rangeToken) {
    params.range = spec.rangeToken;
  } else {
    // 분봉: 야후 한도 내에서 period1/period2 로 최대 구간 요청.
    // now를 TTL 버킷으로 내림 — URL이 TTL 창 동안 고정돼야 fetch 데이터 캐시(키=URL)가 히트한다
    const now = Math.floor(Date.now() / 1000 / spec.ttlSeconds) * spec.ttlSeconds;
    params.period2 = String(now);
    params.period1 = String(now - spec.maxAgeDays! * 86400);
  }

  const raw = await yahooFetch<YahooChartResponse>(
    `/v8/finance/chart/${encodeURIComponent(symbol)}`,
    params,
    spec.ttlSeconds
  );

  if (raw.chart.error) {
    const { code, description } = raw.chart.error;
    if (/not found/i.test(code) || /no data found/i.test(description)) {
      throw new YahooError(404, description || code);
    }
    throw new YahooError(502, description || code);
  }
  const result = raw.chart.result?.[0];
  if (!result?.timestamp?.length || !result.indicators.quote?.[0]) {
    throw new YahooError(404, "no chart data");
  }

  const { timestamp } = result;
  const q = result.indicators.quote[0];
  const candles: Candle[] = [];
  for (let i = 0; i < timestamp.length; i++) {
    const close = q.close[i];
    if (close == null) continue; // 거래정지/결손 봉은 보간 없이 버린다 (지표 왜곡 방지)
    // 마지막 진행 중 봉이 중복 timestamp로 오는 경우: 나중 값으로 교체
    const prev = candles[candles.length - 1];
    const candle: Candle = {
      time: timestamp[i],
      open: q.open[i] ?? close,
      high: q.high[i] ?? close,
      low: q.low[i] ?? close,
      close,
      volume: q.volume[i] ?? 0,
    };
    if (prev && prev.time === candle.time) candles[candles.length - 1] = candle;
    else if (prev && prev.time > candle.time) continue; // 역순 봉 방어
    else candles.push(candle);
  }

  const m = result.meta;
  return {
    meta: {
      symbol: m.symbol,
      name: m.longName || m.shortName || m.symbol,
      currency: m.currency,
      exchange: m.fullExchangeName || m.exchangeName || "",
      gmtoffset: m.gmtoffset,
      regularMarketPrice: m.regularMarketPrice,
      regularMarketTime: m.regularMarketTime,
    },
    candles,
  };
}
