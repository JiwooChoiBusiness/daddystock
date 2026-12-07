// 데이터 비서 질문 기록 (서버 전용) — 답변 품질 분석용. 날짜별 목록, 90일 뒤 자동 삭제.
// 남기는 것: 질문, 부른 도구·조건, 모델, 걸린 시간, 모델 전환·생각 요약 일부, 오류, 답 앞부분, 누가(계정 또는 기기 번호)
// 남기지 않는 것: 진입가·목표가 등 개인 포지션 (원래 AI에도 보내지 않음)
import { randomBytes } from "node:crypto";
import { appendToList, readList, storeEnabled } from "@/lib/server/objectStore";

export const QLOG_DAYS = 90;
const TTL = QLOG_DAYS * 86400;

export interface QLogEntry {
  id: string;
  at: number; // epoch ms
  who: { account?: string; device?: string; ua?: string; page?: string; stock?: string };
  q: string; // 이번 질문
  turns: number; // 함께 보낸 이전 대화 수 (이어 묻기 여부)
  model?: string;
  ms: number;
  calls: { name: string; args: unknown; model?: string; cached?: boolean }[]; // AI가 부른 도구와 조건 (cached: 앞 모델이 받아 둔 결과 재사용)
  notes: string[]; // 모델 전환 사유 등
  thoughts?: string; // 생각 요약 앞부분 (번역본)
  answer?: string; // 답 앞부분
  cards?: number; // 카드 종목 수
  basDd?: string;
  error?: string; // 실패 코드·메시지
}

/** 한국 날짜 YYYYMMDD */
export const kstDay = (t = Date.now()) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
export const newLogId = () => `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;

export async function writeQLog(e: QLogEntry): Promise<void> {
  if (!storeEnabled()) return;
  try {
    await appendToList(`qlog:${kstDay(e.at)}`, JSON.stringify(e), TTL);
  } catch (err) {
    console.error("[qlog] write", err);
  }
}

/** "이상해요" 표시 */
export async function flagQLog(id: string, day: string, note?: string): Promise<void> {
  if (!storeEnabled()) return;
  await appendToList(`qlog-flag:${day}`, JSON.stringify({ id, at: Date.now(), note: note?.slice(0, 200) }), TTL);
}

/** 최근 n일 기록 (최근 날 먼저), 표시된 것은 flagged: true */
export async function readQLogs(days: number): Promise<(QLogEntry & { flagged?: boolean; flagNote?: string })[]> {
  if (!storeEnabled()) return [];
  const out: (QLogEntry & { flagged?: boolean; flagNote?: string })[] = [];
  for (let i = 0; i < Math.min(QLOG_DAYS, Math.max(1, days)); i++) {
    const day = kstDay(Date.now() - i * 86400_000);
    const [logs, flags] = await Promise.all([readList(`qlog:${day}`), readList(`qlog-flag:${day}`)]);
    const flagMap = new Map(flags.map((f) => JSON.parse(f) as { id: string; note?: string }).map((f) => [f.id, f.note ?? ""]));
    for (const t of logs.reverse()) {
      const e = JSON.parse(t) as QLogEntry;
      out.push(flagMap.has(e.id) ? { ...e, flagged: true, flagNote: flagMap.get(e.id) || undefined } : e);
    }
  }
  return out;
}

/** 기기 종류 요약 (전체 User-Agent는 길고 식별성이 높아 요약만) */
export function uaSummary(ua: string | null): string {
  if (!ua) return "";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : "기타";
  const app = /KAKAOTALK/i.test(ua) ? "카톡 브라우저" : /SamsungBrowser/.test(ua) ? "삼성 인터넷" : /CriOS|Chrome/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "";
  return [os, app].filter(Boolean).join(" ");
}
