"use client";

import type { TrendSummary } from "@/lib/signals";

const ALIGNMENT_LABEL = {
  bullish: { text: "정배열", className: "text-up", desc: "이 순서로 정렬돼 있어요" },
  bearish: { text: "역배열", className: "text-down", desc: "이 순서로 정렬돼 있어요" },
  mixed: { text: "혼조", className: "text-secondary", desc: "이평선이 뒤섞여 있어요" },
} as const;

export default function TrendSummaryCard({ summary }: { summary: TrendSummary }) {
  const a = ALIGNMENT_LABEL[summary.alignment];
  const s = summary.lastSignal;

  return (
    <div className="mx-5 rounded-2xl bg-surface p-4">
      <h3 className="text-[13px] font-medium text-secondary">현재 추세</h3>
      <div className={`mt-1.5 text-[20px] font-bold ${a.className}`}>
        {summary.alignment === "bullish" ? "🔺 " : summary.alignment === "bearish" ? "🔻 " : ""}
        {a.text}
      </div>
      <p className="mt-0.5 text-[13px] text-secondary">
        {summary.alignment === "mixed" ? a.desc : `${summary.orderText} ${a.desc}`}
      </p>

      <div className="mt-3 flex flex-col gap-1.5 border-t border-subtle pt-3">
        <div className="flex justify-between text-[13px]">
          <span className="text-secondary">최근 크로스</span>
          {s ? (
            <span className={`font-medium ${s.direction === "golden" ? "text-up" : "text-down"}`}>
              {s.direction === "golden" ? "골든크로스" : "데드크로스"} {s.pair.fastLabel}×{s.pair.slowLabel} ·{" "}
              {summary.barsSince === 0 ? "이번 봉" : `${summary.barsSince}봉 전`}
            </span>
          ) : (
            <span className="text-tertiary">없음</span>
          )}
        </div>
        <div className="flex justify-between text-[13px]">
          <span className="text-secondary">이격도 ({summary.disparityBase})</span>
          {summary.disparity != null ? (
            <span
              className={`tabular font-medium ${
                summary.disparity >= 105 ? "text-up" : summary.disparity <= 95 ? "text-down" : ""
              }`}
            >
              {summary.disparity.toFixed(1)}%
              {summary.disparity >= 105 && " · 과열 주의"}
              {summary.disparity <= 95 && " · 침체권"}
            </span>
          ) : (
            <span className="text-tertiary">—</span>
          )}
        </div>
      </div>
    </div>
  );
}
