// 모의 계좌 화면용 글 (화면·서버 공용, 저장소 없음)
import type { Account, Order, Trade } from "./engine";

/** 1억 230만원 / 523만원 / 8,500원 */
export function wonShort(v: number): string {
  const n = Math.round(v);
  const sign = n < 0 ? "−" : "";
  const a = Math.abs(n);
  if (a >= 1e8) {
    const eok = Math.floor(a / 1e8);
    const man = Math.round((a % 1e8) / 1e4);
    return `${sign}${eok}억${man ? ` ${man.toLocaleString("ko-KR")}만` : ""}원`;
  }
  if (a >= 1e5) return `${sign}${Math.round(a / 1e4).toLocaleString("ko-KR")}만원`;
  return `${sign}${a.toLocaleString("ko-KR")}원`;
}

export const wonFull = (v: number) => `${Math.round(v).toLocaleString("ko-KR")}원`;
export const pctText = (v: number, d = 2) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 10 ** d) / 10 ** d)}%`;

const WD = ["일", "월", "화", "수", "목", "금", "토"];
/** 20261214 / 2026-12-14 → 12/14(월) */
export function ddLabel(dd: string): string {
  const s = dd.replace(/-/g, "");
  const d = new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T00:00:00Z`);
  return `${Number(s.slice(4, 6))}/${Number(s.slice(6, 8))}(${WD[d.getUTCDay()]})`;
}

export function orderText(o: Order): string {
  if (o.side === "buy") return o.amount != null ? `${wonShort(o.amount)}어치 사기` : `${o.qty}주 사기`;
  return o.all ? "전부 팔기" : `${o.qty}주 팔기`;
}

export const TRADE_WHY: Record<Trade["why"], string> = { order: "", stop: "자동 손절", take: "자동 익절" };

export function summary(a: Account) {
  const hv = a.holdings.reduce((t, h) => t + h.qty * h.lastClose, 0);
  const total = Math.round(a.cash + hv);
  return { total, holdings: Math.round(hv), cash: a.cash, ret: ((total - a.start) / a.start) * 100, pnl: total - a.start };
}
