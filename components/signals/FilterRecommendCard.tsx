"use client";

import { useMemo } from "react";
import type { Candle, MaConfig } from "@/lib/types";
import { describePairLabel, optimizeGapFilter, type FilterCandidate } from "@/lib/signals";

interface FilterRecommendCardProps {
  symbol: string;
  dailyCandles: Candle[];
  maLines: MaConfig[];
  confirmBars: number;
  /** 전역 기본 필터 값 */
  globalGapPct: number;
  /** 이 종목의 오버라이드 (없으면 null) */
  overrideGapPct: number | null;
  onApply: (minGapPct: number | null) => void;
}

function CandidateRow({
  icon,
  name,
  candidate,
  active,
  onApply,
}: {
  icon: string;
  name: string;
  candidate: FilterCandidate;
  active: boolean;
  onApply: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-2">
      <div className="min-w-0">
        <div className="text-[14px] font-semibold">
          {icon} {name}{" "}
          <span className="tabular text-accent">{candidate.minGapPct.toFixed(2)}%</span>
        </div>
        <div className="tabular mt-0.5 text-[12px] text-secondary">
          승률 {Math.round(candidate.winRatePct)}% · {candidate.trades}회 · 누적{" "}
          {candidate.cumulativeReturnPct > 0 ? "+" : ""}
          {candidate.cumulativeReturnPct.toFixed(0)}%
        </div>
      </div>
      <button
        onClick={onApply}
        disabled={active}
        className={`h-9 shrink-0 rounded-xl px-3.5 text-[13px] font-semibold ${
          active ? "bg-fill text-tertiary" : "bg-accent text-white"
        }`}
      >
        {active ? "적용됨" : "적용"}
      </button>
    </div>
  );
}

export default function FilterRecommendCard({
  symbol,
  dailyCandles,
  maLines,
  confirmBars,
  globalGapPct,
  overrideGapPct,
  onApply,
}: FilterRecommendCardProps) {
  const rec = useMemo(
    () => optimizeGapFilter(symbol, dailyCandles, maLines, confirmBars),
    [symbol, dailyCandles, maLines, confirmBars]
  );

  if (!rec) return null;

  const effective = overrideGapPct ?? globalGapPct;
  const current = rec.candidates.reduce<FilterCandidate | null>((best, c) => {
    if (!best) return c;
    return Math.abs(c.minGapPct - effective) < Math.abs(best.minGapPct - effective) ? c : best;
  }, null);

  const hasRecommendation = rec.conservative || rec.aggressive;

  return (
    <div className="mx-5 mt-3 rounded-2xl bg-surface p-4">
      <h3 className="text-[13px] font-medium text-secondary">이 종목에 잘 맞는 필터 찾기</h3>
      <p className="mt-0.5 text-[11px] text-tertiary">
        {describePairLabel(rec.pairLabel, "일")} 교차 기준 · 과거 5년 이격 필터 0~0.8% 전수 비교
      </p>

      {hasRecommendation ? (
        <div className="mt-2 divide-y divide-subtle">
          {rec.conservative && (
            <CandidateRow
              icon="🛡️"
              name="보수적"
              candidate={rec.conservative}
              active={overrideGapPct === rec.conservative.minGapPct}
              onApply={() => onApply(rec.conservative!.minGapPct)}
            />
          )}
          {rec.aggressive && (
            <CandidateRow
              icon="⚡"
              name="진보적"
              candidate={rec.aggressive}
              active={overrideGapPct === rec.aggressive.minGapPct}
              onApply={() => onApply(rec.aggressive!.minGapPct)}
            />
          )}
        </div>
      ) : (
        <p className="mt-2 text-[13px] text-secondary">
          거래 표본이 부족해서 추천을 만들 수 없어요
        </p>
      )}

      <div className="mt-2 flex items-center justify-between border-t border-subtle pt-2.5 text-[12px]">
        <span className="tabular text-secondary">
          지금 이 종목: {effective.toFixed(2)}%
          {current && ` (승률 ${Math.round(current.winRatePct)}% · ${current.trades}회)`}
          {overrideGapPct == null && " · 전체 기본값"}
        </span>
        {overrideGapPct != null && (
          <button onClick={() => onApply(null)} className="shrink-0 font-semibold text-accent">
            기본값으로
          </button>
        )}
      </div>
    </div>
  );
}
