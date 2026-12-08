"use client";

import type { StockLevels } from "@/lib/storage/levels";
import { formatPrice } from "@/lib/format";
import type { TouchOdds } from "@/lib/ml/touch";

interface PositionCardProps {
  levels: StockLevels;
  price: number;
  currency: string;
  onEdit: () => void;
  /** 5거래일 안에 목표가·손절가에 닿을 확률 (국내 종목, 일봉 21개 이상일 때) */
  odds?: TouchOdds | null;
}

function pctText(pct: number): string {
  return `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
}

function pnlClass(v: number): string {
  return v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary";
}

export default function PositionCard({ levels, price, currency, onEdit, odds }: PositionCardProps) {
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

      {odds && <OddsLine odds={odds} />}

      {memo && <p className="mt-3 border-t border-subtle pt-3 text-[13px] text-secondary">📝 {memo}</p>}
    </button>
  );
}

const about = (p: number) => `약 ${Math.round(p * 100)}%`;

/** 5거래일 안에 목표가·손절가에 닿을 확률 — 사람 말로 */
function OddsLine({ odds }: { odds: TouchOdds }) {
  let text: string | null = null;
  if (odds.targetFirst != null && odds.stopFirst != null) {
    text = `앞으로 5거래일 안에 목표가에 먼저 닿을 확률은 ${about(odds.targetFirst)}, 손절가에 먼저 닿을 확률은 ${about(odds.stopFirst)}예요. 둘 다 안 닿고 지나갈 확률은 ${about(odds.neither ?? 0)}예요.`;
  } else if (odds.targetTouch != null) {
    text = `앞으로 5거래일 안에 목표가에 한 번이라도 닿을 확률은 ${about(odds.targetTouch)}예요.`;
  } else if (odds.stopTouch != null) {
    text = `앞으로 5거래일 안에 손절가에 한 번이라도 닿을 확률은 ${about(odds.stopTouch)}예요.`;
  }
  if (!text) return null;
  return (
    <div className="mt-3 border-t border-subtle pt-3">
      <p className="text-[13px] leading-relaxed text-secondary">{text}</p>
      <p className="mt-1 text-[11px] text-tertiary">
        3년치 전 종목에서 이 종목만큼 출렁이는 종목들이 비슷한 거리의 가격에 실제로 닿은 비율이에요. 올해는 손절 쪽에 5~8%p 더 자주 닿았어요.
      </p>
    </div>
  );
}
