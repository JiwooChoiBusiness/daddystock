import { storageGet, storageSet } from "./store";

export interface RecentSymbol {
  symbol: string;
  name: string;
  viewedAt: number;
}

export interface RecentData {
  searches: string[];
  symbols: RecentSymbol[];
}

export const RECENT_KEY = "recent";
export const EMPTY_RECENT: RecentData = { searches: [], symbols: [] };
const MAX = 10;

export function getRecent(): RecentData {
  return storageGet<RecentData>(RECENT_KEY, EMPTY_RECENT);
}

// 저장은 항상 새 객체로 (스토어가 참조 비교로 변경을 감지)
export function addRecentSearch(q: string): void {
  const data = getRecent();
  storageSet(RECENT_KEY, {
    ...data,
    searches: [q, ...data.searches.filter((s) => s !== q)].slice(0, MAX),
  });
}

export function removeRecentSearch(q: string): void {
  const data = getRecent();
  storageSet(RECENT_KEY, { ...data, searches: data.searches.filter((s) => s !== q) });
}

export function addRecentSymbol(symbol: string, name: string): void {
  const data = getRecent();
  storageSet(RECENT_KEY, {
    ...data,
    symbols: [
      { symbol, name, viewedAt: Date.now() },
      ...data.symbols.filter((s) => s.symbol !== symbol),
    ].slice(0, MAX),
  });
}
