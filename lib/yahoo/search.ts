import type { SearchResult } from "@/lib/types";
import { YahooError, yahooFetch } from "./client";

interface YahooSearchResponse {
  finance?: { error?: { code: string; description: string } | null };
  quotes?: {
    symbol?: string;
    shortname?: string;
    longname?: string;
    exchange?: string;
    exchDisp?: string;
    quoteType?: string;
  }[];
}

// 야후 exchange 코드 → 표시용 배지
const EXCHANGE_BADGE: Record<string, string> = {
  KSC: "KOSPI",
  KOE: "KOSDAQ",
  KOSDAQ: "KOSDAQ",
  NMS: "NASDAQ",
  NGM: "NASDAQ",
  NCM: "NASDAQ",
  NYQ: "NYSE",
  ASE: "AMEX",
  PCX: "NYSE",
};

// 주의: 야후 검색은 CJK 쿼리를 거부한다 (실측 확인). 한글 검색은 lib/krx 로컬 인덱스가 담당.
export async function fetchSearch(q: string): Promise<SearchResult[]> {
  const raw = await yahooFetch<YahooSearchResponse>(
    "/v1/finance/search",
    { q, quotesCount: "10", newsCount: "0" },
    86400
  );
  // 야후 4xx는 200처럼 JSON 에러 봉투로 올 수 있다 — 빈 결과로 둔갑시키면 CDN에 하루 캐시되므로 throw
  if (raw.finance?.error || !Array.isArray(raw.quotes)) {
    throw new YahooError(502, raw.finance?.error?.description || "yahoo search: unexpected response");
  }
  const results: SearchResult[] = [];
  for (const quote of raw.quotes ?? []) {
    if (!quote.symbol) continue;
    if (quote.quoteType !== "EQUITY" && quote.quoteType !== "ETF") continue;
    results.push({
      symbol: quote.symbol,
      name: quote.longname || quote.shortname || quote.symbol,
      exchange: EXCHANGE_BADGE[quote.exchange ?? ""] || quote.exchDisp || quote.exchange || "",
      type: quote.quoteType,
    });
  }
  // 한국물 상단 정렬 (사용자 성향 반영)
  results.sort((a, b) => Number(isKr(b.symbol)) - Number(isKr(a.symbol)));
  return results;
}

const isKr = (s: string) => s.endsWith(".KS") || s.endsWith(".KQ");
