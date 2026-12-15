"use client";
// 데이터 비서 진행 상황 — 서버가 보낸 routing·agent 이벤트만 그대로 (안 돌린 에이전트는 만들지 않음)
import type { Mode, Routing } from "@/lib/assistant/modes";
import type { AgentProgress } from "@/lib/assistant/trace";
import { MODE_LABEL, ModeIcon } from "./ModePicker";

export type AgentRow = AgentProgress;

/** agent 이벤트 반영: running이면 새 줄, 끝난 상태면 같은 이름의 마지막 running 줄을 바꿈 (같은 분석이 여러 번 돌아도 따로) */
export function mergeAgent(list: AgentRow[], ev: AgentRow): AgentRow[] {
  if (ev.status === "running") return [...list, ev];
  for (let i = list.length - 1; i >= 0; i--) if (list[i].name === ev.name && list[i].status === "running") return list.map((a, j) => (j === i ? ev : a));
  return [...list, ev];
}

export const AGENT_STATUS: Record<AgentRow["status"], { mark: string; text: string; cls: string }> = {
  running: { mark: "●", text: "중", cls: "text-accent animate-pulse" },
  ok: { mark: "✓", text: "완료", cls: "text-accent" },
  empty: { mark: "○", text: "결과 없음", cls: "text-tertiary" },
  partial: { mark: "◐", text: "일부 자료 부족", cls: "text-secondary" },
  error: { mark: "✕", text: "오류", cls: "text-down" },
  cached: { mark: "↺", text: "앞 결과 재사용", cls: "text-tertiary" },
  clarify: { mark: "?", text: "확인 필요", cls: "text-accent" },
  skipped: { mark: "–", text: "건너뜀", cls: "text-tertiary" },
};
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}초`;

/** 지금 돌고 있는 마지막 에이전트 (생각 중 머리줄용) */
export const runningAgent = (rows?: AgentRow[]) => [...(rows ?? [])].reverse().find((a) => a.status === "running") ?? null;

/** '자동 → 종합 분석' 또는 '종합 분석' (직접 고른 경우) */
export function RoutingLabel({ routing, pendingMode }: { routing?: Routing; pendingMode?: Mode }) {
  if (!routing && !pendingMode) return null;
  const resolved = routing?.resolved;
  const requested = routing?.requested ?? pendingMode!;
  return (
    <div className="mb-1 flex items-center gap-1 pl-1 text-[11.5px] font-semibold text-secondary">
      <ModeIcon id={resolved ?? requested} className="h-3.5 w-3.5 text-accent" />
      {requested === "auto" ? (
        <span>
          자동 <span className="text-tertiary">→</span> {resolved ? MODE_LABEL[resolved] : <span className="text-tertiary">고르는 중…</span>}
        </span>
      ) : (
        <span>{MODE_LABEL[resolved ?? requested]}</span>
      )}
    </div>
  );
}

/** 실행한 에이전트 목록. 답이 끝났는데 running으로 남은 줄은 '끝나지 않음' (스트림이 끊긴 경우) */
export function AgentList({ rows, routing, finished }: { rows: AgentRow[]; routing?: Routing; finished: boolean }) {
  if (!rows.length && !routing) return null;
  return (
    <div className="mb-2.5">
      {routing && (
        <div className="mb-1 text-[11.5px] text-tertiary">
          {routing.requested === "auto" ? `자동 선택 → ${MODE_LABEL[routing.resolved]}` : `직접 선택 · ${MODE_LABEL[routing.resolved]}`}
          {routing.reason ? ` · ${routing.reason}` : ""}
        </div>
      )}
      {rows.length > 0 && (
        <ul className="space-y-1">
          {rows.map((a, i) => {
            const stuck = finished && a.status === "running";
            const s = stuck ? { mark: "·", text: "끝나지 않음", cls: "text-tertiary" } : AGENT_STATUS[a.status];
            return (
              <li key={i} className="flex items-baseline gap-2 text-[12.5px]">
                <span className={`w-3.5 shrink-0 text-center font-bold ${s.cls}`} aria-hidden>
                  {s.mark}
                </span>
                <span className="min-w-0 flex-1 text-secondary">
                  {a.title} <span className={stuck ? "text-tertiary" : a.status === "error" ? "text-down" : "text-tertiary"}>{s.text}</span>
                </span>
                {a.status !== "running" && a.ms > 0 && <span className="tabular shrink-0 text-[11px] text-tertiary">{secs(a.ms)}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
