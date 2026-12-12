import { describe, expect, it } from "vitest";
import { plogLine, summarizePaper, type PLogEntry } from "./plogText";

const base = { at: 1_765_500_000_000, who: { account: "u1", name: "아버지" } };
const e = (x: Partial<PLogEntry> & Pick<PLogEntry, "kind">, i = 0): PLogEntry => ({ id: `p${i}`, ...base, ...x });

describe("모의 계좌 기록 글", () => {
  it("시작·주문·취소·손절익절·목록 지움", () => {
    expect(plogLine(e({ kind: "start" }))).toBe("모의 계좌 시작 (가상 1억)");
    expect(plogLine(e({ kind: "order", stock: "삼성전자", side: "buy", amount: 3_000_000, dd: "20261214", sl: 5 }))).toBe("삼성전자 300만원어치 사기 주문 · 12/14(월) 시가 · 손절 −5%");
    expect(plogLine(e({ kind: "order", stock: "삼성전자", side: "sell", all: true, dd: "20261215" }))).toBe("삼성전자 전부 팔기 주문 · 12/15(화) 시가");
    expect(plogLine(e({ kind: "cancel", stock: "삼성전자", side: "buy" }))).toBe("삼성전자 사기 주문 취소");
    expect(plogLine(e({ kind: "stops", stock: "SK하이닉스", sl: 5, tp: null }))).toBe("SK하이닉스 자동 손절 −5% · 익절 끔");
    expect(plogLine(e({ kind: "unsold", stock: "삼성전자" }))).toBe("판 종목 목록에서 삼성전자 지움");
  });

  it("정산: 체결(손익)·자동 손절·체결 안 됨", () => {
    expect(plogLine(e({ kind: "fill", stock: "삼성전자", side: "buy", qty: 20, price: 193_000, dd: "20261207", why: "order" }))).toBe("12/7(월) 샀어요 삼성전자 20주 × 193,000원");
    expect(plogLine(e({ kind: "fill", stock: "삼성전자", side: "sell", qty: 20, price: 178_300, dd: "20261211", why: "stop", pnl: -302_988, pnlPct: -7.85 }))).toBe(
      "12/11(금) 자동 손절로 팔았어요 삼성전자 20주 × 178,300원 · 손익 −30만원 (−7.85%)"
    );
    expect(plogLine(e({ kind: "reject", stock: "삼성전자", side: "buy", dd: "20261214", note: "돈이 모자랐어요" }))).toBe("12/14(월) 삼성전자 사기 체결 안 됨: 돈이 모자랐어요");
  });

  it("월간 집계", () => {
    const d = summarizePaper([
      e({ kind: "start" }, 1),
      e({ kind: "order", stock: "삼성전자", side: "buy", qty: 20, dd: "20261207" }, 2),
      e({ kind: "fill", stock: "삼성전자", side: "sell", qty: 20, price: 178_300, pnl: -300_000, pnlPct: -7.8 }, 3),
      { ...e({ kind: "fill", stock: "NAVER", side: "sell", qty: 1, price: 1, pnl: 50_000, pnlPct: 1 }, 4), who: { account: "u2", name: "관리자" } },
    ]);
    expect(d.total).toBe(4);
    expect(d.byWho).toEqual({ 아버지: 3, 관리자: 1 });
    expect(d.byKind).toEqual({ start: 1, order: 1, fill: 2 });
    expect(d.realizedByWho).toEqual({ 아버지: -300_000, 관리자: 50_000 });
    expect(d.stocks).toEqual([{ key: "삼성전자", count: 1 }]);
    expect(d.events[0]).toMatchObject({ who: "아버지", kind: "start", text: "모의 계좌 시작 (가상 1억)" });
  });
});
