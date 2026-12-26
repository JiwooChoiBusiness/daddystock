// OBV·MACD 지표 전환 — 두 지표의 마지막 화살표가 둘 다 ▲인 종목 (2026-12-26).
// 종목 차트와 같은 함수(obvLines·macd·crossings)로 계산해 차트의 화살표 날짜와 맞춘다.
// 두 신호의 날짜는 달라도 됨: 나중에 돌아선 쪽의 날이 '맞춰진 날'.
import { crossings } from "@/lib/indicators/cross";
import { macd } from "@/lib/indicators/macd";
import { obvLines } from "@/lib/indicators/obv";
import { isIndividualStock } from "./movers";
import type { KrxDailyRow, KrxMarket } from "./openapi";

/** 지표 하나의 마지막 화살표 */
export interface TurnLeg {
  up: boolean;
  dd: string; // 돌아선 날 YYYYMMDD
  ago: number; // 며칠 전 (거래일, 0 = 오늘)
  pct: number; // 그날 등락률 %
  since: number; // 그날 종가 → 오늘 종가 %
}

export interface TurnRow {
  market: KrxMarket;
  code: string;
  name: string;
  close: number;
  changePct: number;
  tradeValue: number;
  obv?: TurnLeg;
  macd?: TurnLeg;
  /** 어제까지 둘 다 ▲였는데 오늘 꺾임: 꺾인 지표, 맞춰졌던 날, 그 뒤 등락 */
  left?: { by: ("OBV" | "MACD")[]; dd: string; since: number };
}

export interface TurnSnapshot {
  basDd: string;
  savedAt: number;
  rows: TurnRow[];
}

/** 화면과 채팅의 기본 대상: 그날 거래대금 10억 이상 */
export const TURN_MIN_TRADE_VALUE = 1e9;
/** MACD가 앞부분 자료에 흔들리지 않을 만큼의 최소 거래일 */
export const TURN_MIN_DAYS = 100;
/** 맞춰진 날 이 이상 올랐으면 따로 표시 */
export const TURN_HOT_PCT = 5;

/** 둘 다 ▲면 맞춰진 날(나중에 돌아선 쪽), 아니면 null */
export function alignedLeg(r: Pick<TurnRow, "obv" | "macd">): TurnLeg | null {
  if (!r.obv?.up || !r.macd?.up) return null;
  return r.obv.ago <= r.macd.ago ? r.obv : r.macd;
}

/** 맞춰진 지 from~to거래일째인가 (오늘 = 1일째). to가 0이면 며칠 됐든 from일째부터 전부 */
export const turnedWithin = (leg: TurnLeg | null | undefined, to: number, from = 1): leg is TurnLeg =>
  !!leg && leg.up && leg.ago + 1 >= from && (to <= 0 || leg.ago < to);

/** 직접 적은 '며칠째' 칸 정리: 1~max 안으로, 거꾸로 적으면 바꿔 줌. 처음부터 끝까지면 null (= 전체) */
export function dayRange(lo: number | null, hi: number | null, max: number): { lo: number | null; hi: number | null } {
  const fit = (v: number) => Math.min(Math.max(1, max), Math.max(1, Math.round(v)));
  const [a, b] = [fit(lo ?? 1), fit(hi ?? max)].sort((x, y) => x - y);
  return { lo: a <= 1 ? null : a, hi: b >= max ? null : b };
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** 지금 가격 단위의 종가·거래량. 등락률과 안 맞게 종가가 뛴 날(액면분할 등)만 배율을 고쳐, 나머지 날은 실제 종가 그대로 */
export function adjustedBars(rows: Pick<KrxDailyRow, "close" | "changePct" | "volume" | "tradeValue">[]): { close: number; volume: number }[] {
  const out = new Array<{ close: number; volume: number }>(rows.length);
  let f = 1;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    // 거래량이 없던 예전 자료는 거래대금 ÷ 종가로 어림
    const volume = r.volume ?? (r.tradeValue && r.close ? r.tradeValue / r.close : 0);
    out[i] = { close: r.close * f, volume: volume / f };
    if (i === 0) break;
    const base = r.close / (1 + (r.changePct || 0) / 100); // 등락률이 말하는 전날 종가
    const prev = rows[i - 1].close;
    if (prev > 0 && base > 0 && Math.abs(base / prev - 1) > 0.005) f *= base / prev;
  }
  return out;
}

/** days: 오래된 날 → 최근 날 (최대 260). 마지막 날 기준. 자료가 모자라면 null */
export function computeTurns(days: { basDd: string; rows: KrxDailyRow[] }[], minDays = TURN_MIN_DAYS): TurnSnapshot | null {
  if (days.length < Math.max(2, minDays)) return null;
  const end = days.length - 1;
  const maps = days.map((d) => new Map(d.rows.map((r) => [`${r.market}:${r.code}`, r])));
  const rows: TurnRow[] = [];
  for (const r of days[end].rows) {
    if (!isIndividualStock(r) || !r.close) continue;
    const key = `${r.market}:${r.code}`;
    // 최근부터 거꾸로, 빠진 날(상장 전·자료 없음)이 나오면 멈춤
    const series: KrxDailyRow[] = [];
    for (let i = end; i >= 0; i--) {
      const x = maps[i].get(key);
      if (!x?.close) break;
      series.push(x);
    }
    series.reverse();
    const n = series.length;
    const bars = adjustedBars(series);
    const ob = obvLines(bars);
    const mc = macd(bars.map((b) => b.close));
    const obvX = crossings(ob.line, ob.signal);
    const macdX = crossings(mc.macdLine, mc.signalLine);
    if (!obvX.length && !macdX.length) continue;

    const ddOf = (i: number) => days[end - (n - 1 - i)].basDd;
    const sinceOf = (i: number) => r2((bars[n - 1].close / bars[i].close - 1) * 100);
    const legOf = (xs: typeof obvX): TurnLeg | undefined => {
      const x = xs.at(-1);
      return x && { up: x.dir === "up", dd: ddOf(x.index), ago: n - 1 - x.index, pct: series[x.index].changePct, since: sinceOf(x.index) };
    };
    const obv = legOf(obvX);
    const macdLeg = legOf(macdX);
    const row: TurnRow = {
      market: r.market, code: r.code, name: r.name, close: r.close, changePct: r.changePct, tradeValue: r.tradeValue ?? 0,
      ...(obv ? { obv } : {}), ...(macdLeg ? { macd: macdLeg } : {}),
    };
    // 어제까지는 둘 다 ▲였나
    const was = (xs: typeof obvX) => xs.filter((x) => x.index < n - 1).at(-1);
    const [yo, ym] = [was(obvX), was(macdX)];
    if (yo?.dir === "up" && ym?.dir === "up" && !(obv?.up && macdLeg?.up)) {
      const at = Math.max(yo.index, ym.index);
      row.left = { by: [...(obv?.up ? [] : ["OBV" as const]), ...(macdLeg?.up ? [] : ["MACD" as const])], dd: ddOf(at), since: sinceOf(at) };
    }
    rows.push(row);
  }
  return { basDd: days[end].basDd, savedAt: Date.now(), rows };
}
