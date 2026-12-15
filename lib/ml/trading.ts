import { krxTradingDay, kstDateString } from "@/lib/market/krxCalendar";
import type { FlowSnapshot } from "@/lib/krx/flows";
import type { KrxSnapshot, MlScoreSnapshot } from "@/lib/krx/snapshot";

const iso = (dd: string) => dd.slice(0, 4) + "-" + dd.slice(4, 6) + "-" + dd.slice(6);
const key = (date: Date) => kstDateString(date).replaceAll("-", "");
const DAY = 86400000;

function session(date: Date) {
  const d = krxTradingDay(date);
  return d.open && !d.calendarStale;
}

/** UTC 자정은 한국 시간 오전 9시. 주말·휴장일·달력 미등록 연도에는 채점하지 않는다. */
export function tradingWindow(dd: string, count: number, history = false): string[] {
  if (!/^\d{8}$/.test(dd) || dd < "20250101") return [];
  const t = Date.parse(iso(dd) + "T00:00:00Z");
  if (!Number.isFinite(t) || key(new Date(t)) !== dd || !session(new Date(t))) return [];
  const out: string[] = [];
  for (let i = history ? 0 : 1; i <= count * 3 + 14 && out.length < count; i++) {
    const date = new Date(t + i * DAY * (history ? -1 : 1));
    if (session(date)) out.push(key(date));
  }
  if (out.length !== count || out.some(d => d < "20250101")) return [];
  return history ? out.reverse() : out;
}

export function beforeEntry(dd: string, savedAt: number) {
  const next = tradingWindow(dd, 1)[0];
  return !!next && savedAt >= Date.parse(iso(dd) + "T15:30:00+09:00") &&
    savedAt < Date.parse(iso(next) + "T09:00:00+09:00");
}

/** 구버전 덮어쓰기 파일은 최초 공개 여부를 확인할 수 없어 실전 집계에서 제외. */
export function eligible(snap: MlScoreSnapshot) {
  return !!snap.inputs && snap.inputs.end === snap.basDd && beforeEntry(snap.basDd, snap.savedAt) &&
    /^\d{8}$/.test(snap.inputs.labelsThrough) && snap.inputs.labelsThrough < snap.basDd &&
    snap.inputs.priceSavedAt > 0 && snap.inputs.priceSavedAt <= snap.savedAt &&
    snap.inputs.flowSavedAt > 0 && snap.inputs.flowSavedAt <= snap.savedAt;
}

const markets = ["KOSPI", "KOSDAQ"] as const;
const investors = ["foreign", "institution", "individual"] as const;

export function checkPrices(days: KrxSnapshot[], end: string) {
  if (days.length !== 130) return "NOT_ENOUGH_HISTORY";
  const expected = tradingWindow(end, 130, true);
  if (days.some((d, i) => d.basDd !== expected[i])) return "PRICE_DATE_GAP";
  if (days.some(d => markets.some(m => !d.rows.some(r => r.market === m && r.close > 0 && Number.isFinite(r.changePct))))) return "PRICE_MARKET_MISSING";
  const last = days.at(-1)!;
  if (last.source === "portal" && !last.final) return "PRICE_NOT_FINAL";
  if (markets.some(m => !last.rows.some(r => r.market === m && (r.open ?? 0) > 0 && (r.mktcap ?? 0) > 0 && (r.tradeValue ?? 0) > 0))) return "PRICE_FIELDS_MISSING";
  return null;
}

/** 개별 종목이 없는 것과 해당 시장·투자자 수집 자체가 실패한 것을 구별한다. */
export function flowsReady(days: KrxSnapshot[], flows: FlowSnapshot[], n: number) {
  if (days.length < n || flows.length < n) return false;
  return flows.slice(-n).every((f, i) => f.basDd === days[days.length - n + i].basDd &&
    markets.every(m => investors.every(inv => f.rows.some(r => r.market === m && Number.isFinite(r[inv]?.[0])))));
}
