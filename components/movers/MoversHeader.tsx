"use client";

import type { ReactNode } from "react";

// 연속 화면 공용 머리: 제목·기준 + 오른쪽 [내보내기] + 가격/수급 전환

export type MoversView = "price" | "flow" | "pattern" | "turn";

export const fmtBasDd = (dd: string) => `${dd.slice(2, 4)}년 ${Number(dd.slice(4, 6))}월 ${Number(dd.slice(6))}일`;

export function ViewToggle({ view, onChange }: { view: MoversView; onChange: (v: MoversView) => void }) {
  return (
    <div className="mt-4 flex gap-1 rounded-xl bg-surface p-1">
      {(
        [
          ["price", "연속"],
          ["flow", "수급"],
          ["pattern", "반등 패턴"],
          ["turn", "지표 전환"],
        ] as [MoversView, string][]
      ).map(([v, label]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={`h-9 flex-1 rounded-lg text-[13px] font-semibold ${view === v ? "bg-fill text-primary" : "text-tertiary"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export default function MoversHeader({
  title,
  subtitle,
  onExport,
  exportDisabled,
  toggle,
}: {
  title: string;
  subtitle: string;
  /** 없으면 [내보내기] 단추를 안 보임 */
  onExport?: () => void;
  exportDisabled?: boolean;
  toggle: ReactNode;
}) {
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">{title}</h1>
          <p className="mt-1 break-keep text-[13px] text-secondary">{subtitle}</p>
        </div>
        {onExport && (
          <button
            onClick={onExport}
            disabled={exportDisabled}
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-surface px-3.5 text-[13px] font-semibold text-secondary disabled:opacity-40"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
            </svg>
            내보내기
          </button>
        )}
      </div>
      {toggle}
    </>
  );
}
