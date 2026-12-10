// 실험실 기록 (서버 전용) — 리포트 기록(lib/report/rlog.ts)과 같은 방식: 날짜별 목록, 90일 뒤 자동 삭제.
// 남기는 것: 누가, 어느 전략·종목에서 무엇을 했는지(새 전략 · 대화 · 차트로 보기 · 여러 종목 · 삭제), 결과 요약, 모델, 걸린 시간, 오류.
// 화면에 보여 줄 글·월간 집계는 llogText.ts (서버 저장소를 안 써서 설정 화면에서도 씀)
import type { NextRequest } from "next/server";
import { appendToList, readList, storeEnabled } from "@/lib/server/objectStore";
import { kstDay, newLogId, uaSummary } from "@/lib/assistant/qlog";
import type { LLogEntry } from "./llogText";

export type { LLogEntry, LLogKind } from "./llogText";

export const LLOG_DAYS = 90;
const TTL = LLOG_DAYS * 86400;

export function llogWho(a: { id: string; name: string }, req: NextRequest): LLogEntry["who"] {
  return { account: a.id, name: a.name, ua: uaSummary(req.headers.get("user-agent")) };
}

export async function writeLLog(e: Omit<LLogEntry, "id">): Promise<void> {
  if (!storeEnabled()) return;
  try {
    await appendToList(`llog:${kstDay(e.at)}`, JSON.stringify({ id: newLogId(), ...e }), TTL);
  } catch (err) {
    console.error("[llog] write", err);
  }
}

/** 최근 n일 기록 (최근 먼저) */
export async function readLLogs(days: number): Promise<LLogEntry[]> {
  if (!storeEnabled()) return [];
  const out: LLogEntry[] = [];
  for (let i = 0; i < Math.min(LLOG_DAYS, Math.max(1, days)); i++) {
    const logs = await readList(`llog:${kstDay(Date.now() - i * 86400_000)}`);
    for (const t of logs.reverse()) out.push(JSON.parse(t) as LLogEntry);
  }
  return out;
}
