"use client";

import type { TrendSummary } from "@/lib/signals";
import { crossPhraseShort } from "@/lib/signals";

const ALIGNMENT_LABEL = {
  bullish: {
    text: "상승 흐름 (정배열)",
    className: "text-up",
    desc: "단기선이 장기선 위에 있어요 — 값이 큰 순서:",
  },
  bearish: {
    text: "하락 흐름 (역배열)",
    className: "text-down",
    desc: "단기선이 장기선 아래에 있어요 — 값이 큰 순서:",
  },
  mixed: { text: "혼조", className: "text-secondary", desc: "이평선이 뒤섞여 방향이 애매해요" },
} as const;

export default function TrendSummaryCard({ summary }: { summary: TrendSummary }) {
  const a = ALIGNMENT_LABEL[summary.alignment];
  const s = summary.lastSignal;

  return (
    <div className="mx-5 rounded-2xl bg-surface p-4">
      <h3 className="text-[13px] font-medium text-secondary">현재 추세 (일봉 기준)</h3>
      <div className={`mt-1.5 text-[20px] font-bold ${a.className}`}>
        {summary.alignment === "bullish" ? "🔺 " : summary.alignment === "bearish" ? "🔻 " : ""}
        {a.text}
      </div>
      <p className="mt-0.5 text-[13px] text-secondary">
        {summary.alignment === "mixed" ? a.desc : `${a.desc} ${summary.orderText}`}
      </p>

      <div className="mt-3 flex flex-col gap-1.5 border-t border-subtle pt-3">
        <div className="flex items-start justify-between gap-3 text-[13px]">
          <span className="shrink-0 text-secondary">최근 신호</span>
          {s ? (
            <span className="text-right">
              <span className={`font-medium ${s.direction === "golden" ? "text-up" : "text-down"}`}>
                {s.direction === "golden" ? "골든크로스" : "데드크로스"} ·{" "}
                {summary.barsSince === 0 ? "오늘" : `${summary.barsSince}일 전`}
              </span>
              <span className="mt-0.5 block text-[12px] text-tertiary">
                {crossPhraseShort(s.pair, s.direction, "일")}
              </span>
            </span>
          ) : (
            <span className="text-tertiary">없음</span>
          )}
        </div>
        <div className="flex justify-between text-[13px]">
          <span className="text-secondary">{summary.disparityBase}일선과 거리</span>
          {summary.disparity != null ? (
            <span
              className={`tabular font-medium ${
                summary.disparity >= 105 ? "text-up" : summary.disparity <= 95 ? "text-down" : ""
              }`}
            >
              {summary.disparity >= 100 ? "+" : ""}
              {(summary.disparity - 100).toFixed(1)}%
              {summary.disparity >= 105 && " · 단기 과열 주의"}
              {summary.disparity <= 95 && " · 많이 빠진 상태"}
            </span>
          ) : (
            <span className="text-tertiary">—</span>
          )}
        </div>
      </div>
    </div>
  );
}
