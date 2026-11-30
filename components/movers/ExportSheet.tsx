"use client";

import { useState, type ReactNode } from "react";
import { MAX_STREAK, MIN_STREAK } from "@/lib/krx/movers";
import BottomSheet from "@/components/ui/BottomSheet";

// 내보내기 시트 (연속 상승·하락 / 연속 순매수·순매도 공용): 범위(2~5일·전체) + Excel/PDF

export type ExportScope = number | "all";
export type ExportFormat = "excel" | "pdf";

interface ExportSheetProps {
  open: boolean;
  onClose: () => void;
  /** 데이터가 있는 최대 연속 일수 (그보다 큰 일수는 비활성) */
  maxAvailable: number;
  defaultScope: number;
  /** 시트 상단 안내 */
  note: string;
  describe: (scope: ExportScope) => string;
  onRun: (format: ExportFormat, scope: ExportScope) => Promise<void>;
  /** 범위 위에 추가 선택 (예: 투자자) */
  children?: ReactNode;
  /** 범위(2~5일·전체) 선택 표시 여부 — 패턴처럼 일수 개념이 없으면 false */
  showScope?: boolean;
}

export default function ExportSheet({
  open,
  onClose,
  maxAvailable,
  defaultScope,
  note,
  describe,
  onRun,
  children,
  showScope = true,
}: ExportSheetProps) {
  const [scope, setScope] = useState<ExportScope>(defaultScope);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const options: ExportScope[] = [...Array.from({ length: MAX_STREAK - MIN_STREAK + 1 }, (_, i) => MIN_STREAK + i), "all"];

  async function run(format: ExportFormat) {
    if (busy) return;
    setBusy(format);
    setError(null);
    try {
      await onRun(format, scope);
    } catch {
      setError("파일을 만들지 못했어요. 잠시 후 다시 시도해 주세요");
    } finally {
      setBusy(null);
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose} title="내보내기">
      <div className="px-5 pb-2">
        <p className="text-[12px] text-tertiary">{note}</p>
        {children}

        {showScope && <div className="mt-3 text-[13px] font-medium text-secondary">범위</div>}
        <div className={`mt-2 grid grid-cols-5 gap-1.5 ${showScope ? "" : "hidden"}`}>
          {options.map((o) => (
            <button
              key={String(o)}
              onClick={() => setScope(o)}
              disabled={o !== "all" && o > maxAvailable}
              className={`h-10 rounded-xl text-[13px] font-semibold disabled:opacity-30 ${
                scope === o ? "bg-accent text-white" : "bg-surface text-secondary"
              }`}
            >
              {o === "all" ? "전체" : `${o}일`}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[12px] text-tertiary">{describe(scope)}</p>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            onClick={() => run("excel")}
            disabled={busy != null}
            className="h-12 rounded-xl bg-[#1D6F42] text-[14px] font-bold text-white disabled:opacity-50"
          >
            {busy === "excel" ? "만드는 중…" : "Excel 받기"}
          </button>
          <button
            onClick={() => run("pdf")}
            disabled={busy != null}
            className="h-12 rounded-xl bg-[#C2362F] text-[14px] font-bold text-white disabled:opacity-50"
          >
            {busy === "pdf" ? "만드는 중…" : "PDF 받기"}
          </button>
        </div>
        {busy === "pdf" && <p className="mt-2 text-[12px] text-tertiary">처음엔 한글 글꼴을 불러오느라 몇 초 걸려요</p>}
        {error && <p className="mt-2 text-[12px] text-down">{error}</p>}
      </div>
    </BottomSheet>
  );
}

/** 파일명용 범위 라벨: 3일 / 전체_2-5일 / 전체_2일 */
export function scopeLabel(scope: ExportScope, maxAvailable: number) {
  if (scope !== "all") return `${scope}일`;
  return `전체_${maxAvailable > MIN_STREAK ? `${MIN_STREAK}-${maxAvailable}` : MIN_STREAK}일`;
}
