// 리포트 에이전트 기록 (서버 전용) — 데이터 비서 질문 기록(lib/assistant/qlog.ts)과 같은 방식: 날짜별 목록, 90일 뒤 자동 삭제.
// 남기는 것: 누가, 어느 대시보드에, 무엇을 요청했는지, 조회한 데이터·도구 단계, 모델, 걸린 시간, 결과(새 버전 또는 오류·멈춤)
import { appendToList, readList, storeEnabled } from "@/lib/server/objectStore";
import { kstDay, newLogId } from "@/lib/assistant/qlog";
import type { TraceEntry } from "./types";

export const RLOG_DAYS = 90;
const TTL = RLOG_DAYS * 86400;

export interface RLogEntry {
  id: string;
  at: number;
  who: { account: string; name: string; ua?: string };
  report: { id: string; title: string };
  q: string; // 요청 (자동 첫 화면이면 빈 글)
  auto: boolean;
  ms: number;
  models: string[]; // 실제로 답한 모델 (계획·작성 순서)
  steps: { tool: string; label: string; ok: boolean; detail: string }[];
  result: "version" | "reply" | "error" | "cancelled";
  ver?: { n: number; label: string };
  reply?: string; // 답 앞부분
  error?: string;
}

export const newRLogId = newLogId;

export function stepsOf(trace: TraceEntry[]): RLogEntry["steps"] {
  return trace.map((t) => ({ tool: t.tool, label: t.label, ok: t.ok, detail: t.detail.slice(0, 160) }));
}

export async function writeRLog(e: RLogEntry): Promise<void> {
  if (!storeEnabled()) return;
  try {
    await appendToList(`rlog:${kstDay(e.at)}`, JSON.stringify(e), TTL);
  } catch (err) {
    console.error("[rlog] write", err);
  }
}

/** 최근 n일 기록 (최근 먼저) */
export async function readRLogs(days: number): Promise<RLogEntry[]> {
  if (!storeEnabled()) return [];
  const out: RLogEntry[] = [];
  for (let i = 0; i < Math.min(RLOG_DAYS, Math.max(1, days)); i++) {
    const logs = await readList(`rlog:${kstDay(Date.now() - i * 86400_000)}`);
    for (const t of logs.reverse()) out.push(JSON.parse(t) as RLogEntry);
  }
  return out;
}
