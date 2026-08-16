import { storageGet, storageSet } from "./store";

export interface RecentSymbol {
  symbol: string;
  name: string;
  viewedAt: number;
}

const KEY = "recent";
const MAX = 10;

interface RecentData {
  searches: string[];
  symbols: RecentSymbol[];
}

const EMPTY: RecentData = { searches: [], symbols: [] };

export function getRecent(): RecentData {
  return storageGet<RecentData>(KEY, EMPTY);
}

export function addRecentSearch(q: string): void {
  const data = getRecent();
  data.searches = [q, ...data.searches.filter((s) => s !== q)].slice(0, MAX);
  storageSet(KEY, data);
}

export function removeRecentSearch(q: string): void {
  const data = getRecent();
  data.searches = data.searches.filter((s) => s !== q);
  storageSet(KEY, data);
}

export function addRecentSymbol(symbol: string, name: string): void {
  const data = getRecent();
  data.symbols = [
    { symbol, name, viewedAt: Date.now() },
    ...data.symbols.filter((s) => s.symbol !== symbol),
  ].slice(0, MAX);
  storageSet(KEY, data);
}
