import { storageGet, storageSet } from "./store";

// 종목별 포지션/가격 레벨: 진입가·수량·목표가·손절가·메모
export interface StockLevels {
  entry?: number;
  qty?: number;
  target?: number;
  stop?: number;
  memo?: string;
  updatedAt: number;
}

export type LevelsMap = Record<string, StockLevels>;

export const LEVELS_KEY = "levels";
export const EMPTY_LEVELS: LevelsMap = {};

export function getLevelsMap(): LevelsMap {
  return storageGet<LevelsMap>(LEVELS_KEY, EMPTY_LEVELS);
}

export function saveLevels(symbol: string, levels: Omit<StockLevels, "updatedAt"> | null): void {
  const map = getLevelsMap();
  const next: LevelsMap = { ...map };
  const isEmpty =
    !levels ||
    (levels.entry == null &&
      levels.qty == null &&
      levels.target == null &&
      levels.stop == null &&
      !levels.memo);
  if (isEmpty) delete next[symbol];
  else next[symbol] = { ...levels, updatedAt: Date.now() };
  storageSet(LEVELS_KEY, next);
}
