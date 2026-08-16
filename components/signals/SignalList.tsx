"use client";

import { useState } from "react";
import type { Signal } from "@/lib/types";
import { crossPhrase } from "@/lib/signals";
import { signalKey } from "@/components/chart/markers";
import { formatBarDate, formatPrice } from "@/lib/format";

interface SignalListProps {
  signals: Signal[]; // 시간순 (오래된 것부터)
  currentPrice: number;
  currency: string;
  gmtoffset: number;
  /** 이평선 단위: "일"/"주"/"개월"/"봉" (unitForInterval 참고) */
  unit: string;
  /** 현재 차트에서 강조 중인 신호 */
  selected?: Signal | null;
  onSelect?: (signal: Signal) => void;
}

const PAGE = 10;

export default function SignalList({
  signals,
  currentPrice,
  currency,
  gmtoffset,
  unit,
  selected,
  onSelect,
}: SignalListProps) {
  const [limit, setLimit] = useState(PAGE);
  const recent = [...signals].reverse(); // 최신순
  const selectedId = selected ? signalKey(selected) : null;

  if (signals.length === 0) {
    return (
      <p className="px-5 py-4 text-[13px] text-secondary">
        아직 감지된 크로스가 없어요 · 이평선 2개 이상이 필요해요
      </p>
    );
  }

  return (
    <>
      <ul className="flex flex-col gap-2.5 px-5 pt-3">
        {recent.slice(0, limit).map((s) => {
          const golden = s.direction === "golden";
          const returnPct = s.price !== 0 ? ((currentPrice - s.price) / s.price) * 100 : 0;
          const isSelected = selectedId != null && signalKey(s) === selectedId;
          return (
            <li key={`${s.time}-${s.pair.fastLabel}-${s.pair.slowLabel}-${s.direction}`}>
              <button
                onClick={() => onSelect?.(s)}
                className={`w-full rounded-2xl bg-surface p-4 text-left ${
                  isSelected ? "ring-2 ring-accent" : ""
                }`}
              >
                {isSelected && (
                  <div className="mb-1.5 text-[11px] font-bold text-accent">📍 차트에 표시 중</div>
                )}
                <div className="flex items-center gap-2">
                  <span
                    className={`shrink-0 rounded-md px-2 py-0.5 text-[12px] font-bold ${
                      golden ? "bg-up-bg text-up" : "bg-down-bg text-down"
                    }`}
                  >
                    {golden ? "골든크로스" : "데드크로스"}
                  </span>
                  {s.pending && (
                    <span className="shrink-0 rounded-md bg-elevated px-1.5 py-0.5 text-[11px] text-tertiary">
                      미확정
                    </span>
                  )}
                </div>
                <div className="mt-2 text-[14px] font-medium">{crossPhrase(s.pair, s.direction, unit)}</div>
                <div className="tabular mt-1 text-[13px] text-secondary">
                  {formatBarDate(s.time, gmtoffset)} · 종가 {formatPrice(s.price, currency)}
                </div>
                {!s.pending && (
                  <div
                    className={`tabular mt-0.5 text-[13px] font-medium ${
                      returnPct > 0 ? "text-up" : returnPct < 0 ? "text-down" : "text-secondary"
                    }`}
                  >
                    이 신호 이후 지금까지 {returnPct > 0 ? "+" : ""}
                    {returnPct.toFixed(2)}%
                  </div>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {recent.length > limit && (
        <div className="px-5 pt-3">
          <button
            onClick={() => setLimit((l) => l + PAGE)}
            className="h-10 w-full rounded-xl bg-surface text-[13px] font-medium text-secondary"
          >
            더보기 ({recent.length - limit}개)
          </button>
        </div>
      )}
    </>
  );
}
