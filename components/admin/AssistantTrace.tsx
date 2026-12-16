"use client";
// 관리자 '데이터 비서' 기록의 AI 실행 내역 — 질문 기록의 routing·trace (lib/assistant/qlog·trace). 예전 기록엔 없을 수 있음 → 없으면 안 보임
import { useMemo } from "react";
import type { QLogEntry } from "@/lib/assistant/qlog";
import type { Mode } from "@/lib/assistant/modes";
import type { Source, Trace, TraceEntry } from "@/lib/assistant/trace";
import { FIELDS } from "@/lib/assistant/methods";
import { describeDecision, GROUPS, MODELS } from "@/lib/ml/consensus";
import { AGENT_STATUS } from "@/components/assistant/RunProgress";
import { MODE_LABEL } from "@/components/assistant/ModePicker";

const KIND: Record<TraceEntry["kind"], { label: string; cls: string; bar: string }> = {
  agent: { label: "에이전트", cls: "bg-accent-bg text-accent", bar: "bg-accent" },
  tool: { label: "도구", cls: "bg-base text-secondary", bar: "bg-tertiary" },
  model: { label: "AI 모델", cls: "bg-up-bg text-up", bar: "bg-up" },
};
const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}초`;
/** "20261215" → "2026.12.15" */
const day = (s?: string) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}` : (s ?? ""));
const stamp = (t: number) => {
  const d = new Date(t + 9 * 3600_000);
  return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(d.getUTCDate()).padStart(2, "0")} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

/** 'KRX 일봉 2026.11.17 ~ 2026.12.15 · 21개 · 버전' — 응답에 있는 값만 */
export function sourceText(s: Source) {
  const range = s.from || s.to ? (s.from && s.to && s.from !== s.to ? `${day(s.from)} ~ ${day(s.to)}` : day(s.to ?? s.from)) : "";
  return [range, s.snapshots != null ? `${s.snapshots}개` : "", s.version ? `버전 ${s.version}` : ""].filter(Boolean).join(" · ");
}

/** 질문 목록 한 줄에 붙일 것: 고른 방식 → 실제 방식, 에이전트 수 */
export function RoutingBadge({ e }: { e: QLogEntry }) {
  const r = e.routing;
  const agents = e.trace?.entries.filter((x) => x.kind === "agent").length ?? 0;
  // 모델 오류는 다음 모델로 넘어가 답이 나온 경우가 대부분 → '모델 재시도'로 따로 (에이전트·도구 오류와 섞으면 성공한 답이 오류로 보임)
  const errors = e.trace?.entries.filter((x) => x.kind !== "model" && x.status === "error").length ?? 0;
  const retries = e.trace?.entries.filter((x) => x.kind === "model" && x.status === "error").length ?? 0;
  if (!r && !e.trace) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-[11px]">
      {r && (
        <span className="rounded-full bg-accent-bg px-1.5 py-0.5 font-semibold text-accent">
          {r.requested === "auto" ? `자동→${MODE_LABEL[r.resolved]}` : MODE_LABEL[r.resolved]}
        </span>
      )}
      {agents > 0 && <span className="rounded-full bg-surface px-1.5 py-0.5 text-tertiary">에이전트 {agents}</span>}
      {e.error ? (
        <span className="rounded-full bg-down-bg px-1.5 py-0.5 font-semibold text-down">실패</span>
      ) : e.trace?.summary ? (
        <span className="rounded-full bg-surface px-1.5 py-0.5 text-tertiary">
          {{ ai: "AI 해석", automatic: "자동 요약", unavailable: "자료 부족" }[e.trace.summary]}
        </span>
      ) : errors > 0 ? (
        <span className="rounded-full bg-down-bg px-1.5 py-0.5 font-semibold text-down">오류 {errors}</span>
      ) : (
        <span className="rounded-full bg-surface px-1.5 py-0.5 text-tertiary">성공</span>
      )}
      {retries > 0 && <span className="rounded-full bg-surface px-1.5 py-0.5 text-tertiary">모델 재시도 {retries}</span>}
    </span>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-2.5 first:mt-0">
      <div className="text-[11.5px] font-bold text-primary">{title}</div>
      <div className="mt-1">{children}</div>
    </div>
  );
}

function Timeline({ entries }: { entries: TraceEntry[] }) {
  const total = Math.max(1, ...entries.map((x) => x.startMs + x.ms));
  return (
    <ol className="space-y-1.5">
      {entries.map((x, i) => {
        const k = KIND[x.kind];
        const st = AGENT_STATUS[x.status];
        return (
          <li key={i} className="rounded-md bg-base px-2 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded px-1.5 py-px text-[10.5px] font-semibold ${k.cls}`}>{k.label}</span>
              <span className="font-semibold text-primary">{x.title}</span>
              <span className="text-[11px] text-tertiary">{x.name}</span>
              <span className={`text-[11px] font-semibold ${st.cls.replace("animate-pulse", "")}`}>
                {st.mark} {st.text}
              </span>
              <span className="tabular ml-auto text-[11px] text-tertiary">
                +{secs(x.startMs)} · {secs(x.ms)}
              </span>
            </div>
            <div className="relative mt-1 h-1.5 overflow-hidden rounded-full bg-surface" aria-hidden>
              <div className={`absolute top-0 h-full rounded-full ${k.bar}`} style={{ left: `${(x.startMs / total) * 100}%`, width: `${Math.max(0.8, (x.ms / total) * 100)}%` }} />
            </div>
            {(x.count != null || x.model || x.codes?.length || x.note) && (
              <div className="mt-1 space-y-0.5 text-[11.5px] text-secondary">
                {(x.count != null || x.model) && <div>{[x.count != null ? `결과 ${x.count.toLocaleString("ko-KR")}` : "", x.model ? `모델 ${x.model}` : ""].filter(Boolean).join(" · ")}</div>}
                {x.tokens != null && <div>{x.tokens.toLocaleString("ko-KR")} 토큰</div>}
                {x.summaries != null && <div>모델에서 받은 생각 요약 {x.summaries}단락</div>}
                {!!x.codes?.length && <div className="break-all text-tertiary">종목 {x.codes.slice(0, 12).join(", ")}{x.codes.length > 12 ? ` 외 ${x.codes.length - 12}` : ""}</div>}
                {x.note && <div className="text-tertiary">{x.note}</div>}
              </div>
            )}
            {x.sources.length > 0 && (
              <div className="mt-0.5 text-[11px] text-tertiary">
                {x.sources.map((s, j) => (
                  <div key={j}>
                    {s.label}
                    {sourceText(s) ? ` · ${sourceText(s)}` : ""}
                  </div>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** 펼친 질문 기록: 라우팅 · 실행 타임라인 · 사용한 데이터 · 적용한 분석 설정 (routing·trace가 없는 예전 기록은 그 칸만 안 보임) */
export function TraceDetails({ e }: { e: QLogEntry }) {
  const r = e.routing;
  const t: Trace | undefined = e.trace;
  const sources = useMemo(() => {
    const seen = new Map<string, Source>();
    for (const x of t?.entries ?? []) for (const s of x.sources) seen.set(`${s.id}|${s.from ?? ""}|${s.to ?? ""}|${s.snapshots ?? ""}|${s.version ?? ""}`, s);
    return [...seen.values()];
  }, [t]);
  if (!r && !t) return null;
  return (
    <div className="mb-2 rounded-md border border-subtle p-2">
      {r && (
        <Section title="라우팅">
          <div>
            고른 방식 <b className="text-primary">{MODE_LABEL[r.requested]}</b> → 실행 <b className="text-primary">{MODE_LABEL[r.resolved]}</b>
          </div>
          {r.reason && <div className="text-tertiary">이유: {r.reason}</div>}
        </Section>
      )}
      {t?.usage && (
        <Section title="AI 생성 요청">
          {t.summary && <div className="font-semibold text-primary">{{ ai: "AI 종합 해석", automatic: "데이터 기반 자동 요약", unavailable: "분석 자료 부족" }[t.summary]}</div>}
          {t.retryOf && <div>저장된 결과 재해석 · 원래 질문 {t.retryOf}</div>}
          {t.deferredModels?.length ? <div className="break-all">최근 오류로 보류한 모델 · {t.deferredModels.join(", ")}</div> : null}
          <div className="tabular">
            {t.usage.calls} / {t.usage.limit}회 · {t.usage.reported ? t.usage.tokens.toLocaleString("ko-KR") + " 토큰" : "토큰 수 미확인"}
            {t.usage.reported < t.usage.calls && t.usage.reported > 0 && ` (${t.usage.reported}회 집계)`}
          </div>
          <div className="text-tertiary">{t.retryOf ? "검색과 계산은 재사용" : "생각 요약 번역과 재시도 포함"}</div>
          {t.usage.fallback && <p>{t.usage.fallback} · 계산 결과 표시</p>}
        </Section>
      )}
      {t?.plans?.map((p, i) => (
        <Section key={i} title={`분석 계획 ${i + 1} · ${p.intent}`}>
          <p className="break-words">{p.tool} · {p.basDd}</p>
          <p className="font-semibold text-primary">{p.selection}</p>
          <p className="text-tertiary">{p.reason}</p>
          {p.extra && <p className="mt-1 text-accent">추가 분석 · {p.extra}</p>}
          {p.checks.map((note, j) => <p key={j} className="mt-1 break-words">{note}</p>)}
        </Section>
      ))}
      {t && t.entries.length > 0 && (
        <Section title={`실행 내역 · ${t.entries.length}개`}>
          <Timeline entries={t.entries} />
        </Section>
      )}
      {t?.entries.map(({ mlReview: panel }, i) => panel && (
        <Section key={i} title={`모델 상호 검증 · ${panel.basDd} · 규칙 ${panel.rule}`}>
          <p>{panel.live ? "통합 등급 공개" : panel.policy ? "ML1 공개 · 모델별 판단은 비교용" : "ML1 공개 · 이전 기록"}</p>
          <p className="my-1 break-words">{MODELS.map(m => m + " " + (panel.versions[m] ?? "미기록")).join(" · ")}</p>
          {panel.reason ? <p>판단 보류 · {panel.reason}</p> : panel.decisions.map(d =>
            <p className="mt-1" key={d.code}><b className="text-primary">{d.code} · {GROUPS[d.group]}</b> {describeDecision(d)}</p>)}
        </Section>
      ))}
      {sources.length > 0 && (
        <Section title="사용한 데이터">
          <ul className="space-y-0.5">
            {sources.map((s, i) => (
              <li key={i}>
                <span className="font-semibold text-primary">{s.label}</span>
                {sourceText(s) && <span className="text-tertiary"> · {sourceText(s)}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {t && (
        <Section title="적용한 분석 설정">
          <div className="text-tertiary">
            분석 기법 버전 {t.methodVersion}
            {t.settings ? ` · 설정 버전 ${t.settings.version}${t.settings.updatedAt ? ` (${stamp(t.settings.updatedAt)} 변경)` : " (기본값)"}` : " · 설정 안 씀 (빠른 검색)"}
          </div>
          {t.settings && (
            <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5">
              {Object.entries(t.settings.values).map(([k, v]) => {
                const f = FIELDS[k as keyof typeof FIELDS];
                return (
                  <div key={k} className="flex justify-between gap-2">
                    <span className="min-w-0 leading-snug text-tertiary">{f?.label ?? k}</span>
                    <span className="tabular shrink-0 text-primary">
                      {v}
                      {f?.unit ?? ""}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Section>
      )}
    </div>
  );
}

/** 모드 거르기: 전체 / 실제 실행 방식별 / 기록 없음(예전) */
export type ModeFilter = "all" | Exclude<Mode, "auto"> | "none";
export const MODE_FILTERS: [ModeFilter, string][] = [
  ["all", "전체"],
  ["quick", "빠른 검색"],
  ["analysis", "종합 분석"],
  ["strategy", "전략 검증"],
  ["none", "기록 없음"],
];
export const modeMatch = (e: QLogEntry, f: ModeFilter) => (f === "all" ? true : f === "none" ? !e.routing : e.routing?.resolved === f);

/** 에이전트별 호출 수·평균 처리 시간·오류 (보이는 기록 기준) */
export function AgentStats({ logs }: { logs: QLogEntry[] }) {
  const rows = useMemo(() => {
    const m = new Map<string, { title: string; kind: TraceEntry["kind"]; n: number; ms: number; err: number; partial: number }>();
    for (const e of logs)
      for (const x of e.trace?.entries ?? []) {
        if (x.kind !== "agent") continue;
        const k = m.get(x.name) ?? { title: x.title, kind: x.kind, n: 0, ms: 0, err: 0, partial: 0 };
        k.n++;
        k.ms += x.ms;
        if (x.status === "error") k.err++;
        if (x.status === "partial") k.partial++;
        m.set(x.name, k);
      }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [logs]);
  const traced = logs.filter((e) => e.trace).length;
  if (!rows.length) return null;
  return (
    <details className="mb-2 rounded-lg bg-surface px-3 py-2">
      <summary className="cursor-pointer text-[12.5px] font-semibold text-secondary">
        에이전트 통계 · 실행 기록 있는 질문 {traced}개
      </summary>
      <table className="mt-1.5 w-full text-[12px]">
        <thead>
          <tr className="text-left text-tertiary">
            <th className="py-0.5 font-normal">에이전트</th>
            <th className="py-0.5 text-right font-normal">호출</th>
            <th className="py-0.5 text-right font-normal">평균</th>
            <th className="py-0.5 text-right font-normal">오류</th>
            <th className="py-0.5 text-right font-normal">일부 부족</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, s]) => (
            <tr key={name} className="border-t border-subtle">
              <td className="py-1">
                <span className="text-primary">{s.title}</span> <span className="text-[11px] text-tertiary">{name}</span>
              </td>
              <td className="tabular py-1 text-right">{s.n}</td>
              <td className="tabular py-1 text-right">{secs(s.ms / s.n)}</td>
              <td className={`tabular py-1 text-right ${s.err ? "text-down" : "text-tertiary"}`}>{s.err}</td>
              <td className="tabular py-1 text-right text-tertiary">{s.partial}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
