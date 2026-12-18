// 종목 일봉 차트 보정 (서버 전용): 야후 국내 시세가 하루 늦게 들어오는 경우가 있어,
// 저장된 KRX 마감 데이터가 더 최신이면 그 날 봉을 KRX 값으로 붙이거나 덮어쓴다.
// → 연속·수급·반등 패턴 화면과 종목 차트가 같은 날·같은 가격을 보여준다.
import type { ChartResponse } from "@/lib/types";
import { loadRecentSnapshots, type KrxSnapshot } from "./snapshot";

const KRX_SYMBOL = /^([0-9A-Z]{6})\.(KS|KQ)$/;
const DAY = 86400;

/** 봉 시각(거래소 시차 적용) → "YYYYMMDD" */
const ymd = (time: number, gmtoffset: number) => new Date((time + gmtoffset) * 1000).toISOString().slice(0, 10).replace(/-/g, "");
const utcDays = (dd: string) => Date.UTC(Number(dd.slice(0, 4)), Number(dd.slice(4, 6)) - 1, Number(dd.slice(6, 8))) / 1000 / DAY;

export function applyKrxOverlay(data: ChartResponse, symbol: string, snaps: KrxSnapshot[]): ChartResponse {
  const m = KRX_SYMBOL.exec(symbol);
  if (!m || data.candles.length === 0) return data;
  const code = m[1];
  const candles = [...data.candles];
  const { gmtoffset } = data.meta;
  let latest: { basDd: string; close: number } | null = null;

  for (const snap of [...snaps].sort((a, b) => a.basDd.localeCompare(b.basDd))) {
    const row = snap.rows.find((r) => r.code === code);
    if (!row || !row.open || row.open <= 0 || !row.close) continue; // 시가 없는 예전 스냅샷·거래정지
    const last = candles[candles.length - 1];
    const lastDd = ymd(last.time, gmtoffset);
    const krx = {
      open: row.open,
      high: row.high && row.high > 0 ? row.high : Math.max(row.open, row.close),
      low: row.low && row.low > 0 ? row.low : Math.min(row.open, row.close),
      close: row.close,
    };
    if (snap.basDd === lastDd) {
      candles[candles.length - 1] = { ...last, ...krx, volume: row.volume || last.volume };
    } else if (snap.basDd > lastDd) {
      // 야후 일봉의 시각 규칙을 그대로 따라 날짜 차이만큼 뒤로 민다
      const time = last.time + (utcDays(snap.basDd) - utcDays(lastDd)) * DAY;
      candles.push({ time, ...krx, volume: row.volume ?? 0 });
    } else {
      continue;
    }
    latest = { basDd: snap.basDd, close: row.close };
  }
  if (!latest) return data;

  const lastDd = ymd(candles[candles.length - 1].time, gmtoffset);
  if (lastDd !== latest.basDd) return { ...data, candles }; // 야후가 더 최신(장중 등) — 현재가는 야후 유지
  // 15:30 KST 마감 시각
  const closeTime = Date.UTC(Number(latest.basDd.slice(0, 4)), Number(latest.basDd.slice(4, 6)) - 1, Number(latest.basDd.slice(6, 8)), 6, 30) / 1000;
  const newer = closeTime > data.meta.regularMarketTime;
  return {
    meta: newer ? { ...data.meta, regularMarketPrice: latest.close, regularMarketTime: closeTime } : data.meta,
    candles,
  };
}

/**
 * 차트를 눌렀을 때 보이는 그날 거래대금·시가총액 (2026-12-18 아버지 요청): 저장된 KRX 마감 자료가 있는 날 봉에 붙이고,
 * 최신 시가총액 ÷ 종가로 상장주식수를 meta.shares에 (자료 없는 날은 화면에서 '약'으로 계산)
 */
export function attachKrxValues(data: ChartResponse, symbol: string, snaps: KrxSnapshot[]): ChartResponse {
  const m = KRX_SYMBOL.exec(symbol);
  if (!m || data.candles.length === 0 || snaps.length === 0) return data;
  const code = m[1];
  const byDay = new Map<string, { tradeValue?: number; mktcap?: number; close: number }>();
  let shares: number | undefined;
  for (const snap of [...snaps].sort((a, b) => a.basDd.localeCompare(b.basDd))) {
    const row = snap.rows.find((r) => r.code === code);
    if (!row || !(row.close > 0)) continue;
    byDay.set(snap.basDd, { tradeValue: row.tradeValue, mktcap: row.mktcap, close: row.close });
    if (row.mktcap && row.mktcap > 0) shares = Math.round(row.mktcap / row.close);
  }
  const { gmtoffset } = data.meta;
  const candles = data.candles.map((c) => {
    const v = byDay.get(ymd(c.time, gmtoffset));
    if (!v) return c;
    return { ...c, ...(v.tradeValue ? { tradeValue: v.tradeValue } : {}), ...(v.mktcap ? { mktcap: v.mktcap } : {}) };
  });
  return { meta: shares ? { ...data.meta, shares } : data.meta, candles };
}

/** 그날 거래대금·시가총액을 붙일 최근 거래일 수 (그 전 날은 화면에서 '약'으로 계산 — 저장소 전송량 고려) */
const VALUE_DAYS = 40;

/** 최근 KRX 스냅샷으로 보정 (실패하면 원본 그대로) */
export async function overlayKrxDaily(data: ChartResponse, symbol: string): Promise<ChartResponse> {
  if (!KRX_SYMBOL.test(symbol)) return data;
  try {
    const snaps = await loadRecentSnapshots(VALUE_DAYS);
    return attachKrxValues(applyKrxOverlay(data, symbol, snaps.slice(-3)), symbol, snaps);
  } catch {
    return data;
  }
}
