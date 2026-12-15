"use client";

import { useEffect, useState } from "react";

// ML 등급 배지: 그날 거래대금 10억+ 종목 중 5일 뒤 시장 대비 상위 10% 예상 / 하위 10%(주의) 예상
// 확률 %는 보정 검증(그림자 운영) 뒤에 노출 — 지금은 등급만.

export type MlGrade = 1 | -1;

export function MlBadge({ g }: { g?: MlGrade }) {
  if (!g) return null;
  return g === 1 ? (
    <span className="shrink-0 rounded-md bg-[rgba(139,92,246,0.15)] px-1.5 py-0.5 text-[11px] font-bold text-[#8B5CF6]">ML 상위</span>
  ) : (
    <span className="shrink-0 rounded-md bg-[rgba(245,158,11,0.15)] px-1.5 py-0.5 text-[11px] font-bold text-[#D97706]">ML 주의</span>
  );
}

export function MlLegend({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p className="mt-2 text-[11px] leading-relaxed text-tertiary">
      <span className="font-semibold text-[#8B5CF6]">ML 상위</span>·<span className="font-semibold text-[#D97706]">ML 주의</span>: 5거래일 뒤 시장 대비
      상위·하위 10% 예상 (거래대금 10억+ 종목). 검증 구간 실적 상위 +1.2% · 주의 −3.0%. 참고용이에요.
    </p>
  );
}

/** 기준일(d)의 ML 등급 — 종목코드 → 1(상위) / -1(주의) */
export function useMlGrades(basDd?: string): Record<string, MlGrade> {
  const [snapshot, setSnapshot] = useState<{ basDd: string; grades: Record<string, MlGrade> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/ml/scores${basDd ? `?d=${basDd}` : ""}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((b: { basDd: string; grades: Record<string, MlGrade> }) => {
        // 다른 날짜 점수를 잘못 붙이지 않도록 기준일이 같을 때만
        if (!cancelled && (!basDd || b.basDd === basDd)) setSnapshot(b);
      })
      .catch(() => { if (!cancelled) setSnapshot(null); });
    return () => {
      cancelled = true;
    };
  }, [basDd]);
  return snapshot && (!basDd || snapshot.basDd === basDd) ? snapshot.grades : {};
}
