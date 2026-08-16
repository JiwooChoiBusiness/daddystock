"use client";

import { useState } from "react";
import type { MaConfig, MaType } from "@/lib/types";
import { MA_PALETTE, MA_PRESETS, MAX_MA_LINES, maColorVar, makeMaLine } from "@/lib/presets";
import BottomSheet from "@/components/ui/BottomSheet";

interface MaSettingsSheetProps {
  open: boolean;
  onClose: () => void;
  lines: MaConfig[];
  onChange: (lines: MaConfig[]) => void;
}

export default function MaSettingsSheet({ open, onClose, lines, onChange }: MaSettingsSheetProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // 기간 입력 중간 상태 (빈 칸 허용 — 유효한 숫자일 때만 커밋)
  const [periodDraft, setPeriodDraft] = useState<string>("");

  function update(id: string, patch: Partial<MaConfig>) {
    onChange(lines.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  function remove(id: string) {
    onChange(lines.filter((l) => l.id !== id));
    if (expandedId === id) setExpandedId(null);
  }

  function add() {
    if (lines.length >= MAX_MA_LINES) return;
    const usedColors = new Set(lines.map((l) => l.color));
    const color = MA_PALETTE.find((c) => !usedColors.has(c)) ?? MA_PALETTE[lines.length % MA_PALETTE.length];
    // 미사용 기간 자동 선택
    const used = new Set(lines.map((l) => `${l.type}${l.period}`));
    const candidates = [5, 10, 20, 60, 120, 240];
    const period = candidates.find((p) => !used.has(`SMA${p}`)) ?? 20;
    const line = { ...makeMaLine(period, "SMA", 0), color };
    onChange([...lines, line]);
    setExpandedId(line.id);
  }

  function setType(line: MaConfig, t: MaType) {
    if (t === line.type) return;
    // 같은 종류+기간 중복 방지 (setPeriod와 대칭)
    if (lines.some((l) => l.id !== line.id && l.type === t && l.period === line.period)) return;
    update(line.id, { type: t });
  }

  function applyPreset(presetId: string) {
    const preset = MA_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      onChange(preset.lines.map((l) => ({ ...l })));
      setExpandedId(null);
    }
  }

  function setPeriod(line: MaConfig, raw: number) {
    if (!Number.isFinite(raw)) return;
    const period = Math.max(1, Math.min(300, Math.round(raw)));
    // 같은 종류+기간 중복 방지
    if (lines.some((l) => l.id !== line.id && l.type === line.type && l.period === period)) return;
    setPeriodDraft(String(period));
    update(line.id, { period });
  }

  function onPeriodInput(line: MaConfig, raw: string) {
    setPeriodDraft(raw);
    const n = Number(raw);
    // 입력 중간의 빈 칸/불완전 값은 커밋하지 않음 (지우고 다시 입력 가능)
    if (raw.trim() === "" || !Number.isFinite(n) || n < 1) return;
    const period = Math.min(300, Math.round(n));
    if (lines.some((l) => l.id !== line.id && l.type === line.type && l.period === period)) return;
    update(line.id, { period });
  }

  function toggleExpanded(line: MaConfig) {
    const next = expandedId === line.id ? null : line.id;
    setExpandedId(next);
    if (next) setPeriodDraft(String(line.period));
  }

  return (
    <BottomSheet open={open} onClose={onClose} title="이동평균선">
      {/* 프리셋 */}
      <div className="flex gap-1.5 overflow-x-auto px-5 pt-3 [scrollbar-width:none]">
        {MA_PRESETS.map((p) => (
          <button
            key={p.id}
            onClick={() => applyPreset(p.id)}
            className="h-8 shrink-0 rounded-full bg-surface px-3.5 text-[12px] font-medium text-secondary"
          >
            {p.name}
          </button>
        ))}
      </div>

      {/* MA 목록 */}
      <ul className="mt-2 px-5">
        {lines.map((line) => {
          const expanded = expandedId === line.id;
          return (
            <li key={line.id} className="border-b border-subtle last:border-b-0">
              <div className="flex h-12 items-center gap-3">
                <button
                  onClick={() => update(line.id, { visible: !line.visible })}
                  className="flex items-center gap-2.5"
                  aria-label={`${line.type} ${line.period} 표시 전환`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ background: maColorVar(line.color), opacity: line.visible ? 1 : 0.25 }}
                  />
                  <span className={`text-[15px] font-medium ${line.visible ? "" : "text-tertiary line-through"}`}>
                    {line.type} {line.period}
                  </span>
                </button>
                <span
                  className="h-0.5 w-8"
                  style={{ background: maColorVar(line.color), opacity: line.visible ? 0.9 : 0.2 }}
                />
                <div className="flex-1" />
                <button onClick={() => toggleExpanded(line)} className="p-2 text-[12px] text-secondary">
                  {expanded ? "닫기" : "편집"}
                </button>
                <button onClick={() => remove(line.id)} className="p-2 text-tertiary" aria-label="삭제">
                  ✕
                </button>
              </div>

              {expanded && (
                <div className="flex flex-col gap-3 pb-4">
                  {/* 종류 */}
                  <div className="flex gap-1 rounded-xl bg-surface p-1">
                    {(["SMA", "EMA"] as MaType[]).map((t) => (
                      <button
                        key={t}
                        onClick={() => setType(line, t)}
                        className={`h-8 flex-1 rounded-lg text-[13px] font-semibold ${
                          line.type === t ? "bg-fill text-primary" : "text-tertiary"
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  {/* 기간 */}
                  <div className="flex items-center gap-3">
                    <span className="text-[13px] text-secondary">기간</span>
                    <button
                      onClick={() => setPeriod(line, line.period - 1)}
                      className="h-11 w-11 rounded-xl bg-surface text-[17px]"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      value={periodDraft}
                      min={1}
                      max={300}
                      onChange={(e) => onPeriodInput(line, e.target.value)}
                      onBlur={() => setPeriodDraft(String(line.period))}
                      className="tabular h-11 w-16 rounded-xl bg-surface text-center text-[15px] font-semibold outline-none"
                    />
                    <button
                      onClick={() => setPeriod(line, line.period + 1)}
                      className="h-11 w-11 rounded-xl bg-surface text-[17px]"
                    >
                      +
                    </button>
                  </div>
                  {/* 색상 */}
                  <div className="flex items-center gap-2.5">
                    <span className="text-[13px] text-secondary">색상</span>
                    {MA_PALETTE.map((c) => (
                      <button
                        key={c}
                        onClick={() => update(line.id, { color: c })}
                        className="flex h-9 w-9 items-center justify-center rounded-full"
                        style={{ background: maColorVar(c) }}
                        aria-label={`색상 ${c}`}
                      >
                        {line.color === c && (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                            <path d="m5 13 4 4L19 7" />
                          </svg>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="px-5 pt-3">
        <button
          onClick={add}
          disabled={lines.length >= MAX_MA_LINES}
          className="h-11 w-full rounded-xl border border-dashed border-subtle text-[14px] font-medium text-secondary disabled:opacity-40"
        >
          + 이평선 추가 {lines.length >= MAX_MA_LINES && `(최대 ${MAX_MA_LINES}개)`}
        </button>
      </div>
    </BottomSheet>
  );
}
