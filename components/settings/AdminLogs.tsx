"use client";
// 설정 화면(관리자만): 리포트 · 실험실 · 모의 계좌 기록 최근 7일 + 계좌 현황·월간 보관본·질문 기록 바로가기
import { useEffect, useState } from "react";
import type { RLogEntry } from "@/lib/report/rlog";
import { LLOG_KIND, llogLines, type LLogEntry } from "@/lib/lab/llogText";
import { PLOG_KIND, plogLine, type PLogEntry } from "@/lib/paper/plogText";

const when = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const RESULT: Record<RLogEntry["result"], string> = { version: "✓", reply: "답만", error: "✕", cancelled: "멈춤" };

export default function AdminLogs() {
  const [logs, setLogs] = useState<RLogEntry[] | null | "hidden">(null);
  const [months, setMonths] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const [lab, setLab] = useState<LLogEntry[] | null>(null);
  const [labMore, setLabMore] = useState(false);
  const [paper, setPaper] = useState<PLogEntry[] | null>(null);
  const [paperMore, setPaperMore] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/report/logs?days=7", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((b: { logs: RLogEntry[] }) => alive && setLogs(b.logs))
      .catch(() => alive && setLogs("hidden"));
    fetch("/api/lab/logs?days=7", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((b: { logs: LLogEntry[] }) => alive && setLab(b.logs))
      .catch(() => alive && setLab([]));
    fetch("/api/paper/logs?days=7", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((b: { logs: PLogEntry[] }) => alive && setPaper(b.logs))
      .catch(() => alive && setPaper([]));
    fetch("/api/admin/digest", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { months: [] }))
      .then((b: { months?: string[] }) => alive && setMonths(b.months ?? []))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (logs === "hidden") return null;
  const shown = Array.isArray(logs) ? logs.slice(0, more ? 100 : 15) : [];
  const labShown = lab ? lab.slice(0, labMore ? 100 : 15) : [];
  const paperShown = paper ? paper.slice(0, paperMore ? 100 : 15) : [];
  return (
    <section className="mt-6">
      <h2 className="text-[13px] font-medium text-secondary">기록 (관리자만 보여요)</h2>
      <div className="mt-2 rounded-2xl bg-surface p-4 text-[12.5px]">
        <div className="font-semibold">리포트 기록 · 최근 7일 {Array.isArray(logs) ? `${logs.length}건` : ""}</div>
        {logs === null ? (
          <p className="mt-2 text-tertiary">불러오는 중…</p>
        ) : shown.length === 0 ? (
          <p className="mt-2 text-tertiary">아직 기록이 없어요</p>
        ) : (
          <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
            {shown.map((e) => (
              <li key={e.id} className="py-2">
                <div className="flex items-baseline gap-1.5 text-[11.5px] text-tertiary">
                  <span>{when(e.at)}</span>
                  <span>· {e.who.name}</span>
                  <span className="min-w-0 truncate">· {e.report.title}</span>
                  <span className="ml-auto shrink-0">{Math.round(e.ms / 1000)}초</span>
                </div>
                <div className="mt-0.5 text-[13px]">{e.q || "(자동 첫 화면)"}</div>
                <div className={`mt-0.5 text-[11.5px] ${e.result === "error" ? "text-down" : "text-secondary"}`}>
                  {RESULT[e.result]} {e.ver ? `V${e.ver.n} ${e.ver.label}` : e.error ?? (e.reply ? e.reply.slice(0, 60) : "")}
                  {e.models.length > 0 && <span className="text-tertiary"> · {[...new Set(e.models)].join(", ")}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {Array.isArray(logs) && logs.length > 15 && !more && (
          <button onClick={() => setMore(true)} className="mt-1 font-semibold text-accent">
            더 보기
          </button>
        )}
        <div className="mt-4 border-t border-subtle pt-3 font-semibold">실험실 기록 · 최근 7일 {lab ? `${lab.length}건` : ""}</div>
        {lab === null ? (
          <p className="mt-2 text-tertiary">불러오는 중…</p>
        ) : labShown.length === 0 ? (
          <p className="mt-2 text-tertiary">아직 기록이 없어요</p>
        ) : (
          <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
            {labShown.map((e) => {
              const l = llogLines(e);
              return (
                <li key={e.id} className="py-2">
                  <div className="flex items-baseline gap-1.5 text-[11.5px] text-tertiary">
                    <span>{when(e.at)}</span>
                    <span>· {e.who.name}</span>
                    <span className="shrink-0">· {LLOG_KIND[e.kind]}</span>
                    <span className="min-w-0 truncate">· {e.strategy.title}</span>
                    {e.ms >= 1000 && <span className="ml-auto shrink-0">{Math.round(e.ms / 1000)}초</span>}
                  </div>
                  <div className="mt-0.5 text-[13px]">{l.head}</div>
                  {l.result && (
                    <div className={`mt-0.5 text-[11.5px] ${e.error ? "text-down" : "text-secondary"}`}>
                      {l.result}
                      {e.models && e.models.length > 0 && <span className="text-tertiary"> · {[...new Set(e.models)].join(", ")}</span>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {lab && lab.length > 15 && !labMore && (
          <button onClick={() => setLabMore(true)} className="mt-1 font-semibold text-accent">
            더 보기
          </button>
        )}
        <div className="mt-4 flex items-baseline justify-between border-t border-subtle pt-3">
          <span className="font-semibold">모의 계좌 기록 · 최근 7일 {paper ? `${paper.length}건` : ""}</span>
          <a href="/api/paper/accounts" target="_blank" rel="noreferrer" className="text-[12px] font-semibold text-accent">
            계좌 현황
          </a>
        </div>
        {paper === null ? (
          <p className="mt-2 text-tertiary">불러오는 중…</p>
        ) : paperShown.length === 0 ? (
          <p className="mt-2 text-tertiary">아직 기록이 없어요</p>
        ) : (
          <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
            {paperShown.map((e) => (
              <li key={e.id} className="py-2">
                <div className="flex items-baseline gap-1.5 text-[11.5px] text-tertiary">
                  <span>{when(e.at)}</span>
                  <span>· {e.who.name}</span>
                  <span>· {PLOG_KIND[e.kind]}</span>
                </div>
                <div className={`mt-0.5 text-[13px] ${e.kind === "reject" ? "text-down" : ""}`}>{plogLine(e)}</div>
              </li>
            ))}
          </ul>
        )}
        {paper && paper.length > 15 && !paperMore && (
          <button onClick={() => setPaperMore(true)} className="mt-1 font-semibold text-accent">
            더 보기
          </button>
        )}
        <div className="mt-3 border-t border-subtle pt-3 text-[12px] text-secondary">
          <div>
            데이터 비서 질문 기록:{" "}
            <a href="/api/assistant/logs?days=7" target="_blank" rel="noreferrer" className="font-semibold text-accent">
              최근 7일
            </a>{" "}
            ·{" "}
            <a href="/api/assistant/logs?days=7&flagged=1" target="_blank" rel="noreferrer" className="font-semibold text-accent">
              &lsquo;이상해요&rsquo;만
            </a>
          </div>
          <div className="mt-1">
            월간 보관본(영구):{" "}
            {months.length === 0 ? (
              <span className="text-tertiary">매달 초에 지난달 것이 만들어져요</span>
            ) : (
              months.map((m, i) => (
                <span key={m}>
                  {i > 0 && " · "}
                  <a href={`/api/admin/digest?m=${m}`} target="_blank" rel="noreferrer" className="font-semibold text-accent">
                    {m.slice(0, 4)}.{m.slice(4)}
                  </a>
                </span>
              ))
            )}
          </div>
          <div className="mt-1">
            저장소 용량:{" "}
            <a href="/api/admin/storage" target="_blank" rel="noreferrer" className="font-semibold text-accent">
              보기
            </a>{" "}
            <span className="text-tertiary">(무료 한도 256MB)</span>
          </div>
          <p className="mt-1 text-[11.5px] text-tertiary">원본 기록은 90일 뒤 지워지고, 질문·요청 원문과 통계는 월간 보관본에 계속 남아요.</p>
        </div>
      </div>
    </section>
  );
}
