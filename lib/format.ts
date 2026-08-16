// 가격/등락/시각 표시 포맷 (표시 계층 전용 — 엔진은 이 파일을 모른다)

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
