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
  // 야후 현재가가 KRX 마감일과 같은 날(또는 더 예전)이면 KRX 정규장 종가가 기준.
  // (야후는 마감 직후 종가 확정 전 가격을 15:30:03 같은 시각으로 주는 경우가 있어 '시각 비교'만으로는 못 거름 — 2026-12-04 삼성전자 188,800 vs KRX 190,100)
  const metaDd = ymd(data.meta.regularMarketTime, gmtoffset);
  const useKrx = metaDd <= latest.basDd;
  return {
    meta: useKrx ? { ...data.meta, regularMarketPrice: latest.close, regularMarketTime: closeTime } : data.meta,
    candles,
  };
}

/** 최근 KRX 스냅샷으로 보정 (실패하면 원본 그대로) */
export async function overlayKrxDaily(data: ChartResponse, symbol: string): Promise<ChartResponse> {
  if (!KRX_SYMBOL.test(symbol)) return data;
  try {
    return applyKrxOverlay(data, symbol, await loadRecentSnapshots(3));
  } catch {
    return data;
  }
}
