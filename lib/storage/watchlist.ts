import { storageGet, storageSet } from "./store";

export interface WatchlistItem {
  symbol: string;
  name: string;
  addedAt: number;
}

export const WATCHLIST_KEY = "watchlist";
export const EMPTY_WATCHLIST: WatchlistItem[] = [];
export const MAX_WATCHLIST = 20; // 홈 진입 시 종목당 API 1회 — 비용 상한

export function getWatchlist(): WatchlistItem[] {
  return storageGet<WatchlistItem[]>(WATCHLIST_KEY, EMPTY_WATCHLIST);
}

export function isInWatchlist(symbol: string): boolean {
  return getWatchlist().some((w) => w.symbol === symbol);
}

/** @returns 추가되면 true, 제거되면 false, 상한 초과로 무시되면 null */
export function toggleWatchlist(symbol: string, name: string): boolean | null {
  const list = getWatchlist();
  if (list.some((w) => w.symbol === symbol)) {
    storageSet(WATCHLIST_KEY, list.filter((w) => w.symbol !== symbol));
    return false;
  }
  if (list.length >= MAX_WATCHLIST) return null;
  storageSet(WATCHLIST_KEY, [...list, { symbol, name, addedAt: Date.now() }]);
  return true;
}
