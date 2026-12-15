"use client";
// 데이터 비서 분석 방식 고르기 — 입력창 바로 위, 대화 AI 앱의 모델 고르기처럼 펼치는 메뉴.
// 선택지는 GET /api/assistant 의 modes (없으면 lib/assistant/modes 의 기본 목록). 자동은 서버가 질문을 보고 정한다
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MODES, type Mode } from "@/lib/assistant/modes";
import type { StrategyTarget } from "@/lib/assistant/strategy";

export type ModeOption = { id: Mode; label: string; description: string };
export const FALLBACK_MODES: ModeOption[] = MODES.map((m) => ({ id: m.id, label: m.label, description: m.description }));

export const MODE_LABEL: Record<Mode, string> = { auto: "자동", quick: "빠른 검색", analysis: "종합 분석", strategy: "전략 검증" };

/** 모드 아이콘 (선 아이콘, 글자색을 따름) */
export function ModeIcon({ id, className = "h-[18px] w-[18px]" }: { id: Mode; className?: string }) {
  const p = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, className, "aria-hidden": true };
  if (id === "quick")
    return (
      <svg {...p}>
        <circle cx="11" cy="11" r="6" />
        <path d="m20 20-4.2-4.2" />
      </svg>
    );
  if (id === "analysis")
    return (
      <svg {...p}>
        <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
      </svg>
    );
  if (id === "strategy")
    return (
      <svg {...p}>
        <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6A2 2 0 0 0 19 18l-5-9V3" />
        <path d="M7.5 15h9" />
      </svg>
    );
  return (
    <svg {...p}>
      <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
    </svg>
  );
}

/** 바깥을 누르거나 Esc면 닫힘. 아래쪽 입력창 위로 펼침 */
function Dropdown({ label, ariaLabel, children, disabled }: { label: ReactNode; ariaLabel: string; children: (close: () => void) => ReactNode; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // 비서 창 전체가 닫히지 않게 메뉴만
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);
  return (
    <div ref={box} className="relative min-w-0">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel}
        className="flex h-9 max-w-full items-center gap-1.5 rounded-full bg-surface px-3 text-[13px] font-semibold text-primary disabled:opacity-40"
      >
        {label}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 text-tertiary transition-transform ${open ? "rotate-180" : ""}`} aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div role="menu" className="absolute bottom-full left-0 z-20 mb-2 w-[min(320px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-subtle bg-surface p-1.5 shadow-xl">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function Item({ checked, disabled, onPick, icon, title, sub }: { checked: boolean; disabled?: boolean; onPick: () => void; icon?: ReactNode; title: string; sub?: string }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      disabled={disabled}
      onClick={onPick}
      className={`flex min-h-[52px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left disabled:opacity-45 ${checked ? "bg-base" : "active:bg-base"}`}
    >
      {icon && <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${checked ? "bg-accent-bg text-accent" : "bg-base text-secondary"}`}>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-primary">{title}</span>
        {sub && <span className="block text-[12px] leading-snug text-tertiary">{sub}</span>}
      </span>
      <span className={`w-5 shrink-0 text-center text-[15px] font-bold text-accent ${checked ? "" : "invisible"}`} aria-hidden>
        ✓
      </span>
    </button>
  );
}

/** 분석 방식 고르기. strategyConfigured가 false면 전략 검증은 고를 수 없고 안내만 */
export function ModePicker({ modes, value, onChange, strategyConfigured, disabled }: { modes: ModeOption[]; value: Mode; onChange: (m: Mode) => void; strategyConfigured: boolean; disabled?: boolean }) {
  const cur = modes.find((m) => m.id === value) ?? modes[0];
  return (
    <Dropdown
      disabled={disabled}
      ariaLabel={`분석 방식: ${cur?.label ?? "자동"} — 바꾸기`}
      label={
        <>
          <ModeIcon id={cur?.id ?? "auto"} className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate">{cur?.label ?? "자동"}</span>
        </>
      }
    >
      {(close) => (
        <>
          <div className="px-3 pb-1 pt-1.5 text-[11.5px] font-semibold text-tertiary">분석 방식</div>
          {modes.map((m) => {
            const off = m.id === "strategy" && !strategyConfigured;
            return (
              <Item
                key={m.id}
                checked={m.id === value}
                disabled={off}
                icon={<ModeIcon id={m.id} />}
                title={m.label}
                sub={off ? "실험실 AI 설정이 필요해요 (관리자)" : m.description}
                onPick={() => {
                  onChange(m.id);
                  close();
                }}
              />
            );
          })}
        </>
      )}
    </Dropdown>
  );
}

/** 전략 검증 대상 — '질문에서'(보내지 않음)가 기본. 직접 고른 종목은 최대 100개 */
export type TargetChoice = { key: string; label: string; sub?: string; target?: StrategyTarget };

export function strategyChoices(stock: { code: string; name: string | null } | null, lastList: { codes: string[]; total: number } | null): TargetChoice[] {
  const out: TargetChoice[] = [
    { key: "ask", label: "질문에서 정하기", sub: "질문에 적은 종목·시장으로 (없으면 되물어요)" },
    { key: "all", label: "전 종목", target: { universe: "all" } },
    { key: "KOSPI", label: "코스피 전체", target: { universe: "KOSPI" } },
    { key: "KOSDAQ", label: "코스닥 전체", target: { universe: "KOSDAQ" } },
    { key: "top100", label: "거래대금 상위 100", target: { universe: "top100" } },
    { key: "top300", label: "거래대금 상위 300", target: { universe: "top300" } },
  ];
  if (stock) out.push({ key: `stock:${stock.code}`, label: stock.name ?? stock.code, sub: "지금 보는 종목", target: { universe: "codes", codes: [stock.code] } });
  if (lastList?.codes.length) {
    const codes = lastList.codes.slice(0, 100);
    out.push({
      key: "last",
      label: `직전 목록 ${codes.length}종목`,
      sub: lastList.total > codes.length ? `앞쪽 ${codes.length}종목만 (최대 100)` : "바로 앞 답의 종목들",
      target: { universe: "codes", codes },
    });
  }
  return out;
}

export function TargetPicker({ choices, value, onChange, disabled }: { choices: TargetChoice[]; value: string; onChange: (key: string) => void; disabled?: boolean }) {
  const cur = choices.find((c) => c.key === value) ?? choices[0];
  return (
    <Dropdown
      disabled={disabled}
      ariaLabel={`검증 대상: ${cur.label} — 바꾸기`}
      label={
        <span className="truncate">
          <span className="font-normal text-tertiary">대상 </span>
          {cur.key === "ask" ? "질문에서" : cur.label}
        </span>
      }
    >
      {(close) => (
        <>
          <div className="px-3 pb-1 pt-1.5 text-[11.5px] font-semibold text-tertiary">검증 대상</div>
          <div className="max-h-[50vh] overflow-y-auto">
            {choices.map((c) => (
              <Item
                key={c.key}
                checked={c.key === cur.key}
                title={c.label}
                sub={c.sub}
                onPick={() => {
                  onChange(c.key);
                  close();
                }}
              />
            ))}
          </div>
        </>
      )}
    </Dropdown>
  );
}
