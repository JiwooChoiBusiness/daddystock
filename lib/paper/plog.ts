// 모의 계좌 기록 (서버 전용) — 실험실 기록(lib/lab/llog.ts)과 같은 방식: 날짜별 목록, 90일 뒤 자동 삭제.
// 남기는 것: 누가 언제 시작·주문·취소·손절익절 설정·판 종목 지움, 정산 때 체결(사고판 값·손익)·체결 안 된 주문.
// 글·월간 집계는 plogText.ts
import type { NextRequest } from "next/server";
import { appendToList, readList, storeEnabled } from "@/lib/server/objectStore";
import { kstDay, newLogId, uaSummary } from "@/lib/assistant/qlog";
import { getAccount } from "@/lib/auth/users";
import type { Order, Trade } from "./engine";
import type { PLogEntry } from "./plogText";

export type { PLogEntry, PLogKind } from "./plogText";

export const PLOG_DAYS = 90;
const TTL = PLOG_DAYS * 86400;

export function plogWho(a: { id: string; name: string }, req: NextRequest): PLogEntry["who"] {
  return { account: a.id, name: a.name, ua: uaSummary(req.headers.get("user-agent")) };
}

export async function writePLog(...es: Omit<PLogEntry, "id">[]): Promise<void> {
  if (!storeEnabled() || !es.length) return;
  try {
    for (const e of es) await appendToList(`plog:${kstDay(e.at)}`, JSON.stringify({ id: newLogId(), ...e }), TTL);
  } catch (err) {
    console.error("[plog] write", err);
  }
}

/** 정산에서 생긴 체결·체결 안 됨 기록 (예약 작업이 정산해도 계좌 주인 이름으로) */
export async function writeSettleLogs(owner: string, ev: { trades: Trade[]; rejected: Order[] }): Promise<void> {
  if (!ev.trades.length && !ev.rejected.length) return;
  const name = (await getAccount(owner).catch(() => null))?.name ?? owner;
  const who = { account: owner, name };
  const at = Date.now();
  await writePLog(
    ...ev.trades
      .slice()
      .reverse()
      .map((t) => ({ at, who, kind: "fill" as const, code: t.code, stock: t.name, side: t.side, qty: t.qty, price: t.price, dd: t.dd, why: t.why, ...(t.pnl != null ? { pnl: t.pnl, pnlPct: t.pnlPct } : {}) })),
    ...ev.rejected.map((o) => ({ at, who, kind: "reject" as const, code: o.code, stock: o.name, side: o.side, dd: o.doneDd, note: o.note }))
  );
}

/** 최근 n일 기록 (최근 먼저) */
export async function readPLogs(days: number): Promise<PLogEntry[]> {
  if (!storeEnabled()) return [];
  const out: PLogEntry[] = [];
  for (let i = 0; i < Math.min(PLOG_DAYS, Math.max(1, days)); i++) {
    const logs = await readList(`plog:${kstDay(Date.now() - i * 86400_000)}`);
    for (const t of logs.reverse()) out.push(JSON.parse(t) as PLogEntry);
  }
  return out;
}
