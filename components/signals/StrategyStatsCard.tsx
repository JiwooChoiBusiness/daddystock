"use client";

import type { StrategyStats } from "@/lib/signals";
import { describePairLabel } from "@/lib/signals";

export default function StrategyStatsCard({ stats }: { stats: StrategyStats }) {
  if (stats.trades === 0 && !stats.open) return null;
  const winRate = stats.trades > 0 ? Math.round((stats.wins / stats.trades) * 100) : null;

  return (
    <div className="mx-5 mt-3 rounded-2xl bg-surface p-4">
      <h3 className="text-[13px] font-medium text-secondary">
        이 종목에서 골든크로스마다 사고 데드크로스마다 팔았다면
      </h3>
      <p className="mt-0.5 text-[11px] text-tertiary">{describePairLabel(stats.pairLabel, "일")} 기준 · 최근 5년</p>
      {stats.trades > 0 && winRate != null ? (
        <div className="tabular mt-2 flex items-baseline gap-3">
          <span className="text-[20px] font-bold">승률 {winRate}%</span>
          <span className="text-[13px] text-secondary">{stats.trades}회 거래</span>
          <span className={`text-[14px] font-semibold ${stats.avgReturnPct > 0 ? "text-up" : stats.avgReturnPct < 0 ? "text-down" : "text-secondary"}`}>
            평균 {stats.avgReturnPct > 0 ? "+" : ""}
            {stats.avgReturnPct.toFixed(1)}%
          </span>
        </div>
      ) : (
        <div className="mt-2 text-[13px] text-secondary">아직 완결된 거래가 없어요</div>
      )}
      {stats.open && (
        <p className="tabular mt-1 text-[12px] text-tertiary">
          지금 보유 중이었다면: 마지막 골든크로스 이후 {stats.open.returnPct > 0 ? "+" : ""}
          {stats.open.returnPct.toFixed(1)}%
        </p>
      )}
      <p className="mt-2 text-[11px] text-tertiary">과거 성과는 참고용이며 미래 수익을 보장하지 않아요</p>
    </div>
  );
}
