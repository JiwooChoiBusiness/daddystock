"use client";

import { useEffect, useState } from "react";
import type { BandPoint } from "@/lib/ml/band";

// 종목 차트 [ML] 켜짐 안내: 등급 + 5거래일 뒤 범위 (확률 %는 보정 검증 뒤)

type Grade = 1 | -1 | 0 | null;

export function useMlGrade(code: string | null): { grade: Grade; basDd?: string } | null {
  const [state, setState] = useState<{ grade: Grade; basDd?: string } | null>(null);
  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    fetch(`/api/ml/scores?code=${code}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((b: { grade: Grade; basDd: string }) => !cancelled && setState({ grade: b.grade, basDd: b.basDd }))
      .catch(() => !cancelled && setState({ grade: null }));
    return () => {
      cancelled = true;
    };
  }, [code]);
  return state;
}

const won = (v: number) => Math.round(v).toLocaleString("ko-KR");

export default function MlChartCard({ band, grade }: { band: BandPoint[] | null; grade: { grade: Grade; basDd?: string } | null }) {
  const end = band?.[band.length - 1];
  const g = grade?.grade;
  const label =
    g === 1 ? (
      <span className="font-bold text-[#8B5CF6]">ML 상위 10%</span>
    ) : g === -1 ? (
      <span className="font-bold text-[#D97706]">ML 주의 (하위 10%)</span>
    ) : g === 0 ? (
      <span className="font-semibold text-secondary">보통</span>
    ) : (
      <span className="text-tertiary">등급 대상 아님 (거래대금 10억 미만 등)</span>
    );
  return (
    <div className="mx-5 mt-2 rounded-xl bg-surface px-3.5 py-2.5 text-[12px] leading-relaxed text-secondary">
      <div className="flex items-center justify-between gap-2">
        <span>
          5거래일 뒤 시장 대비 {grade ? label : "…"}
        </span>
        {grade?.basDd && <span className="shrink-0 text-tertiary">{Number(grade.basDd.slice(4, 6))}/{Number(grade.basDd.slice(6))} 마감 기준</span>}
      </div>
      {end ? (
        <div className="tabular mt-1">
          <span className="text-[#8B5CF6]">5거래일 뒤 범위</span> · 80%: {won(end.q10)}~{won(end.q90)}원 · 50%: {won(end.q25)}~{won(end.q75)}원
        </div>
      ) : (
        <div className="mt-1 text-tertiary">범위를 그리려면 일봉이 21개 이상 필요해요</div>
      )}
      <div className="mt-1 text-[11px] text-tertiary">과거 검증: 80% 범위 실제 적중 78% · 상위 +1.2% / 주의 −3.0% (5일, 시장 대비). 참고용이에요.</div>
    </div>
  );
}
