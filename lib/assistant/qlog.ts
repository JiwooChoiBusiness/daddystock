// 데이터 비서 질문 기록 (서버 전용) — 답변 품질 분석용. 날짜별 목록, 90일 뒤 자동 삭제.
// 남기는 것: 질문, 부른 도구·조건, 모델, 걸린 시간, 모델 전환·생각 요약 일부, 오류, 답 앞부분, 누가(계정 또는 기기 번호)
// 남기지 않는 것: 진입가·목표가 등 개인 포지션 (원래 AI에도 보내지 않음)
// 차트 사진 (2026-12-15): 원본은 안 남김. 폰에서 차트 부분만 잘라 320px로 줄인 JPEG(10KB 안팎)를 따로 30일, 기록엔 읽은 결과(봉 모양·확실한지·이유)만
import { randomBytes } from "node:crypto";
import type { Routing } from "./modes";
import type { Trace } from "./trace";
import { appendToList, getText, putTextTTL, readList, storeEnabled } from "@/lib/server/objectStore";

export const QLOG_DAYS = 90;
const TTL = QLOG_DAYS * 86400;

export interface QLogEntry {
  routing?: Routing;
  trace?: Trace;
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
  photo?: PhotoLog;
}

/** 차트 사진 질문: 누가 읽었나(폰 픽셀/AI)·몇 봉·확실한지·못 읽은 이유·읽은 모양, 미리보기 사진이 있는지 */
export interface PhotoLog {
  via: "phone" | "ai";
  count?: number; // 요청한 봉 수
  total?: number; // 사진 속 봉 전체 수 (폰 판독)
  confidence?: "high" | "review" | "low";
  reason?: string;
  pattern?: string; // 읽은 모양 ("양:o,h,l,c …")
  img?: boolean; // 미리보기 사진을 따로 남겼나
  edited?: boolean; // 사용자가 미리보기에서 봉을 직접 고쳐서 보냄 (2026-12-16)
}

export const PHOTO_DAYS = 30;
const photoKey = (day: string, id: string) => `qlog-img:${day}:${id}`;
/** 미리보기 사진 (base64 JPEG, 머리말 없이) — 30일 뒤 저절로 지워짐 */
export async function savePhotoThumb(id: string, at: number, b64: string): Promise<void> {
  if (!storeEnabled()) return;
  try {
    await putTextTTL(photoKey(kstDay(at), id), b64, PHOTO_DAYS * 86400);
  } catch (err) {
    console.error("[qlog] photo", err);
  }
}
export const readPhotoThumb = (id: string, day: string) => (storeEnabled() ? getText(photoKey(day, id)) : Promise.resolve(null));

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
