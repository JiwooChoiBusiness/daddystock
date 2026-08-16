"use client";

import type { StockLevels } from "@/lib/storage/levels";
import { formatPrice } from "@/lib/format";

interface PositionCardProps {
  levels: StockLevels;
  price: number;
  currency: string;
  onEdit: () => void;
}

function pctText(pct: number): string {
  return `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
}

function pnlClass(v: number): string {
  return v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary";
}

export default function PositionCard({ levels, price, currency, onEdit }: PositionCardProps) {
  const { entry, qty, target, stop, memo } = levels;
  const pnlPct = entry != null && entry > 0 ? (price / entry - 1) * 100 : null;
  const pnlAmount = entry != null && qty != null ? (price - entry) * qty : null;
  const value = qty != null ? price * qty : null;

  const targetHit = target != null && price >= target;
  const stopHit = stop != null && price <= stop;

  return (
    <button onClick={onEdit} className="mx-5 block w-[calc(100%-2.5rem)] rounded-2xl bg-surface p-4 text-left">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-medium text-secondary">내 포지션</h3>
        <span className="text-[12px] text-tertiary">편집</span>
      </div>

      {entry != null && pnlPct != null ? (
        <>
          <div className={`tabular mt-1.5 text-[22px] font-bold ${pnlClass(pnlPct)}`}>
            {pnlAmount != null ? (
              <>
                {pnlAmount > 0 ? "+" : pnlAmount < 0 ? "-" : ""}
                {formatPrice(Math.abs(pnlAmount), currency)}{" "}
                <span className="text-[16px] font-semibold">({pctText(pnlPct)})</span>
              </>
            ) : (
              pctText(pnlPct)
            )}
          </div>
          <div className="tabular mt-0.5 text-[13px] text-secondary">
            진입 {formatPrice(entry, currency)}
            {qty != null && ` · ${qty.toLocaleString("ko-KR")}주`}
            {value != null && ` · 평가 ${formatPrice(value, currency)}`}
          </div>
        </>
      ) : (
        <div className="mt-1.5 text-[14px] text-secondary">진입가를 입력하면 수익률이 보여요</div>
      )}

      {(target != null || stop != null) && (
        <div className="mt-3 flex flex-col gap-1.5 border-t border-subtle pt-3">
          {target != null && (
            <div className="flex justify-between text-[13px]">
              <span className="text-secondary">목표가 {formatPrice(target, currency)}</span>
              {targetHit ? (
                <span className="font-bold text-up">🎯 도달!</span>
              ) : (
                <span className="tabular font-medium">{pctText((target / price - 1) * 100)} 남음</span>
              )}
            </div>
          )}
          {stop != null && (
            <div className="flex justify-between text-[13px]">
              <span className="text-secondary">손절가 {formatPrice(stop, currency)}</span>
              {stopHit ? (
                <span className="font-bold text-down">⚠️ 이탈</span>
              ) : (
                <span className="tabular font-medium text-secondary">
                  {/* 현재가 기준 하락 여유 (거리이므로 부호 없이) */}
                  여유 {((1 - stop / price) * 100).toFixed(2)}%
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {memo && <p className="mt-3 border-t border-subtle pt-3 text-[13px] text-secondary">📝 {memo}</p>}
    </button>
  );
}
