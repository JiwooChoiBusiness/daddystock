import type { SearchResult } from "@/lib/types";
import { yahooFetch } from "./client";

interface YahooSearchResponse {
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
