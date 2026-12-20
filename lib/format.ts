// 가격/등락/시각 표시 포맷 (표시 계층 전용 — 엔진은 이 파일을 모른다)

import type { Candle } from "@/lib/types";

/** 원 → "3,200만" / "2.5억" / "25억" / "3,489억" / "1,003.8조" (10억 미만은 소수 한 자리) */
export function eokText(won: number): string {
  const eok = won / 1e8;
  if (eok >= 10000) return `${(eok / 10000).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}조`;
  if (eok >= 10) return `${Math.round(eok).toLocaleString("ko-KR")}억`;
  if (eok >= 1) return `${eok.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}억`;
  return `${Math.round(won / 1e4).toLocaleString("ko-KR")}만`;
}

export interface DayValue {
  won: number;
  /** true = KRX 마감 자료가 없어 계산한 근사값 ('약') */
  approx: boolean;
}

/**
 * 그날(일봉) 거래대금·시가총액 (2026-12-18 차트 정보 상자, 12-20 가격 옆에도).
 * KRX 마감 자료(최근 40거래일, 장 마감 저녁에 들어옴)가 있으면 정확, 없으면 '약':
 * 거래대금 ≈ 거래량 × (고+저+종)/3 · 시가총액 ≈ 상장주식수 × 종가(장중이면 현재가)
 */
export function dayValues(c: Candle, shares?: number): { tradeValue: DayValue | null; mktcap: DayValue | null } {
  const tradeValue = c.tradeValue
    ? { won: c.tradeValue, approx: false }
    : c.volume
      ? { won: c.volume * ((c.high + c.low + c.close) / 3), approx: true }
      : null;
  const mktcap = c.mktcap ? { won: c.mktcap, approx: false } : shares ? { won: shares * c.close, approx: true } : null;
  return { tradeValue, mktcap };
}

export const dayValueText = (v: DayValue) => `${v.approx ? "약 " : ""}${eokText(v.won)}`;

export function formatPrice(value: number, currency: string): string {
  if (currency === "KRW") return `${Math.round(value).toLocaleString("ko-KR")}원`;
  const formatted = value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (currency === "USD") return `$${formatted}`;
  return `${formatted} ${currency}`;
}

/** 축/컴팩트 표시용 — 통화 기호 없이 */
export function formatAxisPrice(value: number, currency: string): string {
  if (currency === "KRW") return Math.round(value).toLocaleString("ko-KR");
  return value.toFixed(2);
}

export function formatChange(price: number, prevClose: number, currency: string) {
  const diff = price - prevClose;
  const pct = prevClose !== 0 ? (diff / prevClose) * 100 : 0;
  const sign = diff > 0 ? "+" : diff < 0 ? "-" : "";
  const arrow = diff > 0 ? "▲" : diff < 0 ? "▼" : "";
  const abs = Math.abs(diff);
  const amount = currency === "KRW" ? Math.round(abs).toLocaleString("ko-KR") : abs.toFixed(2);
  return {
    diff,
    text: `${arrow} ${amount} (${sign}${Math.abs(pct).toFixed(2)}%)`,
    direction: diff > 0 ? ("up" as const) : diff < 0 ? ("down" as const) : ("flat" as const),
  };
}

/** epoch(초) + 거래소 오프셋(초) → "25년 8월 16일 15:30" (거래소 현지 시각, 한국식) */
export function formatMarketTime(epochSec: number, gmtoffset: number): string {
  const d = new Date((epochSec + gmtoffset) * 1000);
  const yy = String(d.getUTCFullYear()).slice(2);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  return `${yy}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${hh}:${mi}`;
}

/** epoch(초) → "25년 8월 12일" (신호 목록용, 거래소 현지 날짜, 한국식) */
export function formatBarDate(epochSec: number, gmtoffset: number): string {
  const d = new Date((epochSec + gmtoffset) * 1000);
  const yy = String(d.getUTCFullYear()).slice(2);
  return `${yy}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}
