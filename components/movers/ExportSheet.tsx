"use client";

import { useState } from "react";
import type { KrxSnapshot } from "@/lib/krx/snapshot";
import { MAX_STREAK, MIN_STREAK } from "@/lib/krx/movers";
import BottomSheet from "@/components/ui/BottomSheet";

interface ExportSheetProps {
  open: boolean;
  onClose: () => void;
  days: KrxSnapshot[];
  defaultStreak: number;
}

type Scope = number | "all";
type Format = "excel" | "pdf";

export default function ExportSheet({ open, onClose, days, defaultStreak }: ExportSheetProps) {
  const [scope, setScope] = useState<Scope>(defaultStreak);
  const [busy, setBusy] = useState<Format | null>(null);
  const [error, setError] = useState<string | null>(null);

  const basDd = days[days.length - 1]?.basDd ?? "";
  const maxAvailable = Math.min(MAX_STREAK, days.length);
  const options: Scope[] = [
    ...Array.from({ length: MAX_STREAK - MIN_STREAK + 1 }, (_, i) => MIN_STREAK + i),
    "all",
  ];

  async function run(format: Format) {
    if (busy) return;
    setBusy(format);
    setError(null);
    try {
      const mod = await import("@/lib/export/movers");
      const results = mod.resultsFor(days.map((d) => d.rows), scope);
      const label =
        scope === "all" ? `전체_${maxAvailable > MIN_STREAK ? `${MIN_STREAK}-${maxAvailable}` : MIN_STREAK}일` : `${scope}일`;
      const filename = `연속상승하락_${label}_${basDd}.${format === "excel" ? "xlsx" : "pdf"}`;
      if (format === "excel") await mod.exportExcel(results, { basDd }, filename);
      else await mod.exportPdf(results, { basDd }, filename);
    } catch {
      setError("파일을 만들지 못했어요. 잠시 후 다시 시도해 주세요");
    } finally {
      setBusy(null);
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose} title="내보내기">
      <div className="px-5 pb-2">
        <p className="text-[12px] text-tertiary">코스피·코스닥 모두 담겨요 (시장 열로 구분)</p>

        <div className="mt-3 text-[13px] font-medium text-secondary">범위</div>
        <div className="mt-2 grid grid-cols-5 gap-1.5">
          {options.map((o) => {
            const disabled = o !== "all" && o > maxAvailable;
            return (
              <button
                key={String(o)}
                onClick={() => setScope(o)}
                disabled={disabled}
                className={`h-10 rounded-xl text-[13px] font-semibold disabled:opacity-30 ${
                  scope === o ? "bg-accent text-white" : "bg-surface text-secondary"
                }`}
              >
                {o === "all" ? "전체" : `${o}일`}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[12px] text-tertiary">
          {scope === "all"
            ? `2~${maxAvailable}일 연속 결과 전부 · 엑셀은 데이터 한 장(조건 열로 구분), PDF는 일수별 보고서`
            : `${scope}일 연속 상승·하락 종목 · 엑셀은 데이터 한 장, PDF는 보고서`}
        </p>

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
