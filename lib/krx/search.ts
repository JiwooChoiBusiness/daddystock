import type { SearchResult } from "@/lib/types";

// 한글 종목명 검색: 야후 검색 API가 CJK 쿼리를 거부하므로 (실측 확인)
// KRX 전 종목 인덱스(data/krx.json, scripts/build-krx-index.mjs로 생성)를
// 지연 로드해서 클라이언트에서 즉시 검색한다.

interface KrxItem {
  name: string;
  symbol: string;
  market: "KOSPI" | "KOSDAQ";
}

let indexPromise: Promise<KrxItem[]> | null = null;

function loadIndex(): Promise<KrxItem[]> {
  indexPromise ??= import("@/data/krx.json").then((m) => m.default as KrxItem[]);
  return indexPromise;
}

export function hasHangul(q: string): boolean {
  return /[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(q);
}

/** 심볼 → 한글 종목명 (야후 meta는 영문명이라 KR 종목은 KRX 인덱스로 대체) */
export async function getKrxName(symbol: string): Promise<string | null> {
  if (!symbol.endsWith(".KS") && !symbol.endsWith(".KQ")) return null;
  const index = await loadIndex();
  return index.find((item) => item.symbol === symbol)?.name ?? null;
}

export async function searchKrx(q: string, limit = 20): Promise<SearchResult[]> {
  const index = await loadIndex();
  // 대소문자 정규화: "lg화학" → "LG화학", "iM금융지주"도 역방향 매칭 (종목명에 라틴 문자 혼용 다수)
  const query = q.replace(/\s+/g, "").toUpperCase();
  if (!query) return [];

  const starts: KrxItem[] = [];
  const contains: KrxItem[] = [];
  // 숫자 4~6자리: 종목코드 앞부분으로 찾기 (005930 → 삼성전자)
  const byCode = /^\d{4,6}$/.test(query);
  for (const item of index) {
    if (byCode) {
      if (item.symbol.startsWith(query)) starts.push(item);
      if (starts.length >= limit) break;
      continue;
    }
    const name = item.name.replace(/\s+/g, "").toUpperCase();
    if (name.startsWith(query)) starts.push(item);
    else if (name.includes(query)) contains.push(item);
    if (starts.length >= limit) break;
  }
  return [...starts, ...contains].slice(0, limit).map((item) => ({
    symbol: item.symbol,
    name: item.name,
    exchange: item.market,
    type: "EQUITY" as const,
  }));
}
