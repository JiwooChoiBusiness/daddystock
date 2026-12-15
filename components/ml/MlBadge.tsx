"use client";

import { useEffect, useState } from "react";

// ML 등급 배지: 그날 거래대금 10억+ 종목 중 5거래일 뒤 시장 평균 대비 상위 10% 예상 / 하위 10%(주의) 예상. 공개 등급은 ML1만.
// 확률 %는 보정 검증 뒤에만 노출 - 목록에서는 등급만.

export type MlGrade = 1 | -1;

/** 등급 색·뜻 (목록 배지와 종목 ML 카드가 같이 씀). 라이트 모드는 글자를 진하게 해 흰 바탕에서도 잘 보이게 */
export const ML_TONE = {
  1: {
    label: "상위",
    icon: "▲",
    chip: "bg-[rgba(139,92,246,0.18)] text-[#A78BFA] [[data-theme=light]_&]:bg-[rgba(139,92,246,0.12)] [[data-theme=light]_&]:text-[#6D28D9]",
    text: "text-[#A78BFA] [[data-theme=light]_&]:text-[#6D28D9]",
    meaning: "5거래일 뒤 시장 평균보다 나을 것으로 본 상위 10%",
  },
  [-1]: {
    label: "주의",
    icon: "!",
    chip: "bg-[rgba(245,158,11,0.16)] text-[#F59E0B] [[data-theme=light]_&]:bg-[rgba(245,158,11,0.14)] [[data-theme=light]_&]:text-[#B45309]",
    text: "text-[#F59E0B] [[data-theme=light]_&]:text-[#B45309]",
    meaning: "5거래일 뒤 시장 평균보다 못할 것으로 본 하위 10%",
  },
} as const;

export function MlBadge({ g }: { g?: MlGrade }) {
  if (!g) return null;
  const t = ML_TONE[g];
  return (
    <span
      title={`ML ${t.label}: ${t.meaning}`}
      aria-label={`ML ${t.label}: ${t.meaning}`}
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-bold leading-none ${t.chip}`}
    >
      <span aria-hidden className="text-[9px]">
        {t.icon}
      </span>
      ML {t.label}
    </span>
  );
}

export function MlLegend({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    // 목록 위에 붙으므로 평소엔 한 줄, 누르면 자세한 뜻
    <details className="group mt-3 rounded-xl bg-surface px-3.5 py-2.5 text-[12px] leading-relaxed text-secondary">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
        <MlBadge g={1} />
        <MlBadge g={-1} />
        <span className="min-w-0 flex-1">5거래일 전망 상위·하위 10%</span>
        <span className="shrink-0 text-[11px] text-tertiary">
          뜻 보기 <span className="inline-block transition-transform group-open:rotate-180">▾</span>
        </span>
      </summary>
      <ul className="mt-2 space-y-1.5">
        {([1, -1] as const).map((g) => (
          <li key={g} className="flex items-start gap-2">
            <MlBadge g={g} />
            <span>{ML_TONE[g].meaning} 종목이에요.</span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5">그날 거래대금 10억 원 이상인 종목만 점수를 매겨요. 배지가 없으면 가운데 80%(보통)이거나 대상이 아닌 종목이에요.</p>
      <p className="mt-1">
        지난 검증 기간(5/27~11/20)에 5거래일 뒤 시장 평균과 비교하면 상위는 +1.2%, 주의는 -3.0%였어요 (사고파는 비용 빼기 전). 참고용이에요.
      </p>
    </details>
  );
}

/** 기준일(d)의 ML 등급 - 종목코드 → 1(상위) / -1(주의) */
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
