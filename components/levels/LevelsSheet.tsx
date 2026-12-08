"use client";

import { useState } from "react";
import type { StockLevels } from "@/lib/storage/levels";
import { formatPrice } from "@/lib/format";
import BottomSheet from "@/components/ui/BottomSheet";
import { suggestStop } from "@/lib/ml/touch";

interface LevelsSheetProps {
  open: boolean;
  onClose: () => void;
  symbol: string;
  currentPrice: number;
  currency: string;
  levels: StockLevels | undefined;
  onSave: (levels: Omit<StockLevels, "updatedAt"> | null) => void;
  /** 최근 14일 평균 하루 진폭 (ATR, 가격 단위) — 있으면 손절가 제안 */
  atr?: number | null;
  /** 국내 종목 (호가 단위로 내림) */
  krx?: boolean;
}

type LevelsFormProps = Omit<LevelsSheetProps, "open" | "onClose">;

interface Draft {
  entry: string;
  qty: string;
  target: string;
  stop: string;
  memo: string;
}

function toDraft(levels: StockLevels | undefined): Draft {
  return {
    entry: levels?.entry != null ? String(levels.entry) : "",
    qty: levels?.qty != null ? String(levels.qty) : "",
    target: levels?.target != null ? String(levels.target) : "",
    stop: levels?.stop != null ? String(levels.stop) : "",
    memo: levels?.memo ?? "",
  };
}

function parseNum(s: string): number | undefined {
  const n = Number(s);
  return s.trim() !== "" && Number.isFinite(n) && n > 0 ? n : undefined;
}

export default function LevelsSheet({ open, onClose, ...formProps }: LevelsSheetProps) {
  return (
    <BottomSheet open={open} onClose={onClose} title="내 포지션">
      {/* 닫히면 언마운트 → 다시 열릴 때 저장된 값으로 초기화됨 */}
      {open && <LevelsForm key={formProps.symbol} {...formProps} />}
    </BottomSheet>
  );
}

function LevelsForm({ currentPrice, currency, levels, onSave, atr, krx }: LevelsFormProps) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(levels));

  function commit(next: Draft) {
    setDraft(next);
    onSave({
      entry: parseNum(next.entry),
      qty: parseNum(next.qty),
      target: parseNum(next.target),
      stop: parseNum(next.stop),
      memo: next.memo.trim() || undefined,
    });
  }

  const roundPrice = (v: number) => (currency === "KRW" ? Math.round(v) : Math.round(v * 100) / 100);
  const entryBase = parseNum(draft.entry) ?? currentPrice;

  // 변동성 기준 손절가 제안: 진입가 − 하루 평균 진폭 × 2
  const atrPct = atr && currentPrice > 0 ? (atr / currentPrice) * 100 : null;
  const suggested = atr ? suggestStop(entryBase, atr, !!krx) : null;

  const priceField = (
    key: "entry" | "target" | "stop",
    label: string,
    quicks: { label: string; value: () => number }[],
    note?: React.ReactNode
  ) => (
    <div className="border-b border-subtle py-3.5 last:border-b-0">
      <div className="flex items-center justify-between">
        <span className="text-[14px] text-secondary">{label}</span>
        <input
          type="number"
          inputMode="decimal"
          value={draft[key]}
          placeholder={String(roundPrice(currentPrice))}
          onChange={(e) => commit({ ...draft, [key]: e.target.value })}
          className="tabular h-10 w-36 rounded-xl bg-surface px-3 text-right text-[15px] font-semibold outline-none placeholder:text-tertiary"
        />
      </div>
      <div className="mt-2 flex gap-1.5">
        {quicks.map((q) => (
          <button
            key={q.label}
            onClick={() => commit({ ...draft, [key]: String(roundPrice(q.value())) })}
            className="h-9 rounded-full bg-surface px-3 text-[12px] font-medium text-secondary"
          >
            {q.label}
          </button>
        ))}
        {draft[key] && (
          <button
            onClick={() => commit({ ...draft, [key]: "" })}
            className="h-9 rounded-full px-3 text-[12px] text-tertiary"
          >
            지우기
          </button>
        )}
      </div>
      {note && <p className="mt-2 text-[12px] leading-relaxed text-tertiary">{note}</p>}
    </div>
  );

  return (
    <>
      <p className="px-5 pt-1 text-[12px] text-tertiary">
        현재가 {formatPrice(currentPrice, currency)} · 입력하면 바로 저장돼요
      </p>
      <div className="px-5">
        {priceField("entry", "진입가 (평균 매수가)", [
          { label: "현재가", value: () => currentPrice },
        ])}

        {/* 수량 */}
        <div className="flex items-center justify-between border-b border-subtle py-3.5">
          <div>
            <span className="text-[14px] text-secondary">수량 (주)</span>
            <p className="mt-0.5 text-[11px] text-tertiary">입력하면 평가금액·손익이 금액으로 보여요</p>
          </div>
          <input
            type="number"
            inputMode="numeric"
            value={draft.qty}
            placeholder="0"
            onChange={(e) => commit({ ...draft, qty: e.target.value })}
            className="tabular h-10 w-24 rounded-xl bg-surface px-3 text-right text-[15px] font-semibold outline-none placeholder:text-tertiary"
          />
        </div>

        {priceField("target", "목표가", [
          { label: "+5%", value: () => entryBase * 1.05 },
          { label: "+10%", value: () => entryBase * 1.1 },
          { label: "+20%", value: () => entryBase * 1.2 },
        ])}
        {priceField(
          "stop",
          "손절가",
          [
            ...(suggested != null && suggested > 0
              ? [{ label: `제안 ${formatPrice(suggested, currency)}`, value: () => suggested }]
              : []),
            { label: "-3%", value: () => entryBase * 0.97 },
            { label: "-5%", value: () => entryBase * 0.95 },
            { label: "-10%", value: () => entryBase * 0.9 },
          ],
          atrPct != null && suggested != null ? (
            <>
              이 종목은 최근 2주 동안 하루에 보통 ±{atrPct.toFixed(1)}% 움직였어요. 그래서 진입가에서 그 2배(약 −{(((entryBase - suggested) / entryBase) * 100).toFixed(1)}%) 아래인{" "}
              {formatPrice(suggested, currency)}을 손절가로 제안해요. 너무 가까우면 평소 출렁임에도 손절이 나요.
            </>
          ) : undefined
        )}

        {/* 메모 */}
        <div className="py-3.5">
          <span className="text-[14px] text-secondary">메모</span>
          <input
            type="text"
            value={draft.memo}
            maxLength={80}
            placeholder="왜 샀는지, 전략 한 줄"
            onChange={(e) => commit({ ...draft, memo: e.target.value })}
            className="mt-2 h-11 w-full rounded-xl bg-surface px-3.5 text-[14px] outline-none placeholder:text-tertiary"
          />
        </div>

        {levels != null && (
          <button
            onClick={() => {
              if (window.confirm("이 종목의 포지션 정보를 모두 지울까요?")) {
                onSave(null);
                setDraft(toDraft(undefined));
              }
            }}
            className="mb-2 h-11 w-full rounded-xl text-[14px] font-medium text-down"
          >
            포지션 전체 지우기
          </button>
        )}
      </div>
    </>
  );
}
