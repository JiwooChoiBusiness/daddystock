// 월간 보관본 (영구 보관) — 데이터 비서 질문 기록·리포트 기록·실험실 기록·모의 계좌 기록은 90일 뒤 지워지므로, 매달 초 지난달 것을 한 장으로 모아 둔다.
// 남기는 것: 질문·요청 원문 전체(답 내용은 뺌), 계정별·날짜별 사용량, 자주 쓴 도구·조건, 모델, 걸린 시간, 실패·'이상해요'.
// AI 없이 단순 집계. 키: digest/YYYYMM.json (만료 없음)
import { getText, listKeys, putText, readList, storeEnabled } from "@/lib/server/objectStore";
import type { QLogEntry } from "@/lib/assistant/qlog";
import type { RLogEntry } from "@/lib/report/rlog";
import { summarizeLab, type LabDigest, type LLogEntry } from "@/lib/lab/llogText";
import { summarizePaper, type PaperDigest, type PLogEntry } from "@/lib/paper/plogText";

type Count = Record<string, number>;
const bump = (c: Count, k: string, n = 1) => {
  c[k] = (c[k] ?? 0) + n;
};
const top = (c: Count, n: number) =>
  Object.entries(c)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([key, count]) => ({ key, count }));
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
const stableArgs = (v: unknown): string => {
  if (!v || typeof v !== "object") return JSON.stringify(v ?? {});
  return JSON.stringify(Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))));
};

export interface MonthDigest {
  month: string; // YYYYMM
  generatedAt: number;
  activeDays: number;
  assistant: {
    total: number;
    byWho: { key: string; count: number }[];
    byDay: Count;
    avgMs: number;
    models: Count;
    tools: Count;
    topConditions: { key: string; count: number }[]; // 도구 + 조건
    errors: { key: string; count: number }[];
    flagged: { at: number; who: string; q: string; note?: string }[];
    questions: { at: number; who: string; q: string; tools: string[]; error?: boolean; flagged?: boolean }[];
  };
  report: {
    total: number;
    byWho: { key: string; count: number }[];
    byResult: Count;
    avgMs: number;
    models: Count;
    dataTools: Count;
    dashboards: { key: string; count: number }[]; // 제목별 요청 수
    errors: { key: string; count: number }[];
    requests: { at: number; who: string; title: string; q: string; result: string; ver?: string }[];
  };
  lab?: LabDigest; // 2026-12 부터 (그 전 보관본엔 없음)
  paper?: PaperDigest; // 2026-12 부터
}

/** 그 달의 날짜들 YYYYMMDD */
function daysOf(month: string): string[] {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(4, 6));
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}${String(i + 1).padStart(2, "0")}`);
}

export async function buildDigest(month: string): Promise<MonthDigest> {
  const qByWho: Count = {};
  const qByDay: Count = {};
  const qModels: Count = {};
  const qTools: Count = {};
  const qConds: Count = {};
  const qErrors: Count = {};
  const qMs: number[] = [];
  const flagged: MonthDigest["assistant"]["flagged"] = [];
  const questions: MonthDigest["assistant"]["questions"] = [];
  const rByWho: Count = {};
  const rResult: Count = {};
  const rModels: Count = {};
  const rData: Count = {};
  const rDash: Count = {};
  const rErrors: Count = {};
  const rMs: number[] = [];
  const requests: MonthDigest["report"]["requests"] = [];
  const labLogs: LLogEntry[] = [];
  const paperLogs: PLogEntry[] = [];
  let activeDays = 0;

  for (const day of daysOf(month)) {
    const [ql, qf, rl, ll, pl] = await Promise.all([readList(`qlog:${day}`), readList(`qlog-flag:${day}`), readList(`rlog:${day}`), readList(`llog:${day}`), readList(`plog:${day}`)]);
    if (ql.length || rl.length || ll.length || pl.length) activeDays++;
    for (const t of ll) labLogs.push(JSON.parse(t) as LLogEntry);
    for (const t of pl) paperLogs.push(JSON.parse(t) as PLogEntry);
    const flags = new Map(qf.map((f) => JSON.parse(f) as { id: string; note?: string }).map((f) => [f.id, f.note ?? ""]));
    for (const t of ql) {
      const e = JSON.parse(t) as QLogEntry;
      const who = e.who.account ?? (e.who.device ? `기기 ${e.who.device.slice(0, 6)}` : "알 수 없음");
      bump(qByWho, who);
      bump(qByDay, day);
      if (e.model) bump(qModels, e.model);
      qMs.push(e.ms);
      for (const c of e.calls) {
        bump(qTools, c.name);
        bump(qConds, `${c.name} ${stableArgs(c.args)}`);
      }
      if (e.error) bump(qErrors, e.error.slice(0, 120));
      const isFlag = flags.has(e.id);
      if (isFlag) flagged.push({ at: e.at, who, q: e.q.slice(0, 300), note: flags.get(e.id) || undefined });
      questions.push({ at: e.at, who, q: e.q.slice(0, 300), tools: [...new Set(e.calls.map((c) => c.name))], ...(e.error ? { error: true } : {}), ...(isFlag ? { flagged: true } : {}) });
    }
    for (const t of rl) {
      const e = JSON.parse(t) as RLogEntry;
      bump(rByWho, e.who.name);
      bump(rResult, e.result);
      rMs.push(e.ms);
      for (const m of e.models) bump(rModels, m);
      for (const s of e.steps) if (s.tool === "query_data" && s.ok) bump(rData, s.detail.split(" ")[0] || "데이터");
      bump(rDash, e.report.title);
      if (e.error) bump(rErrors, e.error.slice(0, 120));
      requests.push({ at: e.at, who: e.who.name, title: e.report.title, q: (e.q || "(자동 첫 화면)").slice(0, 300), result: e.result, ...(e.ver ? { ver: `V${e.ver.n} ${e.ver.label}` } : {}) });
    }
  }

  return {
    month,
    generatedAt: Date.now(),
    activeDays,
    assistant: {
      total: questions.length,
      byWho: top(qByWho, 20),
      byDay: qByDay,
      avgMs: avg(qMs),
      models: qModels,
      tools: qTools,
      topConditions: top(qConds, 30),
      errors: top(qErrors, 10),
      flagged,
      questions,
    },
    report: {
      total: requests.length,
      byWho: top(rByWho, 20),
      byResult: rResult,
      avgMs: avg(rMs),
      models: rModels,
      dataTools: rData,
      dashboards: top(rDash, 30),
      errors: top(rErrors, 10),
      requests,
    },
    lab: summarizeLab(labLogs),
    paper: summarizePaper(paperLogs),
  };
}

export const digestKey = (month: string) => `digest/${month}.json`;

export async function saveDigest(d: MonthDigest): Promise<void> {
  await putText(digestKey(d.month), JSON.stringify(d));
}

export async function loadDigest(month: string): Promise<MonthDigest | null> {
  const t = storeEnabled() ? await getText(digestKey(month)) : null;
  return t ? (JSON.parse(t) as MonthDigest) : null;
}

/** 보관본이 있는 달 (최근 먼저) */
export async function listDigestMonths(): Promise<string[]> {
  if (!storeEnabled()) return [];
  return (await listKeys("digest/"))
    .map((k) => k.slice("digest/".length, "digest/".length + 6))
    .filter((m) => /^\d{6}$/.test(m))
    .sort()
    .reverse();
}

/** 지난달 (한국 시간 기준) YYYYMM */
export function prevMonth(now = Date.now()): string {
  const d = new Date(now + 9 * 3600_000);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth(); // 0-based → 지난달 번호
  return m === 0 ? `${y - 1}12` : `${y}${String(m).padStart(2, "0")}`;
}

/** 지난달 보관본이 없으면 만든다 (예약 작업이 매일 부름 — 이미 있으면 아무것도 안 함) */
export async function ensurePrevMonthDigest(now = Date.now()): Promise<{ month: string; created: boolean }> {
  const month = prevMonth(now);
  if (!storeEnabled() || (await loadDigest(month))) return { month, created: false };
  await saveDigest(await buildDigest(month));
  return { month, created: true };
}
