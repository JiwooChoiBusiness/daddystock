// 모의 계좌 기록의 모양 · 보여 줄 글 · 월간 집계 — 저장소 코드가 없어서 서버(기록·보관본)와 설정 화면이 같이 씀
import { ddLabel, wonShort } from "./format";

export type PLogKind = "start" | "order" | "cancel" | "stops" | "unsold" | "fill" | "reject";

export interface PLogEntry {
  id: string;
  at: number;
  who: { account: string; name: string; ua?: string };
  kind: PLogKind;
  code?: string;
  stock?: string; // 종목 이름
  side?: "buy" | "sell";
  qty?: number;
  amount?: number;
  all?: boolean;
  price?: number; // 체결가
  dd?: string; // 체결(예정)일
  sl?: number | null;
  tp?: number | null;
  why?: "order" | "stop" | "take";
  pnl?: number;
  pnlPct?: number;
  note?: string;
}

export const PLOG_KIND: Record<PLogKind, string> = { start: "시작", order: "주문", cancel: "취소", stops: "손절·익절", unsold: "목록 지움", fill: "체결", reject: "체결 안 됨" };

const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}%`;
const what = (e: PLogEntry) => (e.side === "buy" ? (e.amount != null ? `${wonShort(e.amount)}어치 사기` : `${e.qty}주 사기`) : e.all ? "전부 팔기" : `${e.qty}주 팔기`);

/** 기록 한 건을 한 줄로 */
export function plogLine(e: PLogEntry): string {
  switch (e.kind) {
    case "start":
      return `모의 계좌 시작 (가상 1억)${e.note ? ` · ${e.note}` : ""}`;
    case "order":
      return `${e.stock} ${what(e)} 주문 · ${e.dd ? `${ddLabel(e.dd)} 시가` : ""}${e.sl ? ` · 손절 −${e.sl}%` : ""}${e.tp ? ` · 익절 +${e.tp}%` : ""}`;
    case "cancel":
      return `${e.stock} ${e.side === "buy" ? "사기" : "팔기"} 주문 취소`;
    case "stops":
      return `${e.stock} 자동 ${e.sl ? `손절 −${e.sl}%` : "손절 끔"} · ${e.tp ? `익절 +${e.tp}%` : "익절 끔"}`;
    case "unsold":
      return `판 종목 목록에서 ${e.stock} 지움`;
    case "fill": {
      const how = e.why === "stop" ? "자동 손절로 " : e.why === "take" ? "자동 익절로 " : "";
      const base = `${e.dd ? `${ddLabel(e.dd)} ` : ""}${how}${e.side === "buy" ? "샀어요" : "팔았어요"} ${e.stock} ${e.qty?.toLocaleString("ko-KR")}주 × ${e.price?.toLocaleString("ko-KR")}원`;
      return e.pnl != null ? `${base} · 손익 ${e.pnl >= 0 ? "+" : "−"}${wonShort(Math.abs(e.pnl))} (${pct(e.pnlPct ?? 0)})` : base;
    }
    case "reject":
      return `${e.dd ? `${ddLabel(e.dd)} ` : ""}${e.stock} ${e.side === "buy" ? "사기" : "팔기"} 체결 안 됨${e.note ? `: ${e.note}` : ""}`;
  }
}

type Count = Record<string, number>;
const bump = (c: Count, k: string, n = 1) => {
  c[k] = (c[k] ?? 0) + n;
};

export interface PaperDigest {
  total: number;
  byWho: Count;
  byKind: Count;
  realizedByWho: Count; // 판 손익 합 (원)
  stocks: { key: string; count: number }[]; // 주문한 종목
  events: { at: number; who: string; kind: PLogKind; text: string }[];
}

/** 월간 보관본의 모의 계좌 부분 (AI 없이 단순 집계) */
export function summarizePaper(entries: PLogEntry[]): PaperDigest {
  const byWho: Count = {};
  const byKind: Count = {};
  const realized: Count = {};
  const stocks: Count = {};
  for (const e of entries) {
    bump(byWho, e.who.name);
    bump(byKind, e.kind);
    if (e.kind === "fill" && e.pnl != null) bump(realized, e.who.name, e.pnl);
    if (e.kind === "order" && e.stock) bump(stocks, e.stock);
  }
  return {
    total: entries.length,
    byWho,
    byKind,
    realizedByWho: realized,
    stocks: Object.entries(stocks)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([key, count]) => ({ key, count })),
    events: entries.map((e) => ({ at: e.at, who: e.who.name, kind: e.kind, text: plogLine(e).slice(0, 200) })),
  };
}
