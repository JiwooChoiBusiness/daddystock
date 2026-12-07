// 계정별로 서버에 저장하는 사용자 데이터 (관심종목·진입가·화면 설정·종목별 필터) — 형식 검사와 첫 로그인 합치기.
// 서버·브라우저 공용 (순수 함수). 브라우저 저장 키(td.v1.*)와 이름이 같다.
export const SYNC_KEYS = ["watchlist", "levels", "settings", "signalOverrides"] as const;
export type SyncKey = (typeof SYNC_KEYS)[number];
export type SyncData = Partial<Record<SyncKey, unknown>>;
export const isSyncKey = (k: unknown): k is SyncKey => typeof k === "string" && (SYNC_KEYS as readonly string[]).includes(k);

export const MAX_WATCHLIST = 20; // lib/storage/watchlist.ts와 같음
const MAX_MAP = 300;
const MAX_JSON = 64 * 1024;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const SYMBOL = /^[A-Za-z0-9.^=\-]{1,20}$/;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);

/** 저장해도 되는 모양으로 다듬기 — 이상하면 null */
export function sanitizeValue(key: SyncKey, value: unknown): unknown | null {
  if (JSON.stringify(value ?? null).length > MAX_JSON) return null;
  if (key === "watchlist") {
    if (!Array.isArray(value)) return null;
    const seen = new Set<string>();
    const out: { symbol: string; name: string; addedAt: number }[] = [];
    for (const w of value) {
      if (!isObj(w) || typeof w.symbol !== "string" || !SYMBOL.test(w.symbol) || seen.has(w.symbol)) continue;
      seen.add(w.symbol);
      out.push({ symbol: w.symbol, name: str(w.name, 60) ?? w.symbol, addedAt: num(w.addedAt) ?? Date.now() });
      if (out.length >= MAX_WATCHLIST) break;
    }
    return out;
  }
  if (key === "levels") {
    if (!isObj(value)) return null;
    const out: Record<string, Record<string, unknown>> = {};
    for (const [sym, l] of Object.entries(value).slice(0, MAX_MAP)) {
      if (!SYMBOL.test(sym) || !isObj(l)) continue;
      const v: Record<string, unknown> = { updatedAt: num(l.updatedAt) ?? Date.now() };
      for (const f of ["entry", "qty", "target", "stop"] as const) if (num(l[f]) != null) v[f] = l[f];
      const memo = str(l.memo, 500);
      if (memo) v.memo = memo;
      out[sym] = v;
    }
    return out;
  }
  if (key === "signalOverrides") {
    if (!isObj(value)) return null;
    const out: Record<string, { minGapPct: number }> = {};
    for (const [sym, o] of Object.entries(value).slice(0, MAX_MAP)) {
      if (SYMBOL.test(sym) && isObj(o) && num(o.minGapPct) != null) out[sym] = { minGapPct: o.minGapPct as number };
    }
    return out;
  }
  // settings: 화면 설정 객체 (부분일 수 있음 — 브라우저가 기본값과 합쳐 씀)
  return isObj(value) ? value : null;
}

type Watch = { symbol: string; name: string; addedAt: number };
type Levels = Record<string, { updatedAt?: number }>;

/**
 * 첫 로그인 합치기: 이 기기(local)에 있던 값과 계정(server)에 있던 값.
 * 관심종목은 합집합(계정 순서 먼저, 상한 20), 진입가는 종목별 최근 수정 우선,
 * 화면 설정은 계정에 있으면 계정 것, 종목별 필터는 계정 우선 합집합.
 */
export function mergeData(server: SyncData, local: SyncData): SyncData {
  const out: SyncData = {};
  for (const key of SYNC_KEYS) {
    const s = server[key] != null ? sanitizeValue(key, server[key]) : null;
    const l = local[key] != null ? sanitizeValue(key, local[key]) : null;
    if (s == null && l == null) continue;
    if (s == null) out[key] = l;
    else if (l == null) out[key] = s;
    else if (key === "watchlist") {
      const list = [...(s as Watch[])];
      for (const w of l as Watch[]) if (!list.some((x) => x.symbol === w.symbol)) list.push(w);
      out[key] = list.slice(0, MAX_WATCHLIST);
    } else if (key === "levels") {
      const merged: Levels = { ...(s as Levels) };
      for (const [sym, lv] of Object.entries(l as Levels)) {
        if (!merged[sym] || (lv.updatedAt ?? 0) > (merged[sym].updatedAt ?? 0)) merged[sym] = lv;
      }
      out[key] = merged;
    } else if (key === "signalOverrides") {
      out[key] = { ...(l as object), ...(s as object) };
    } else {
      out[key] = s; // settings
    }
  }
  return out;
}
