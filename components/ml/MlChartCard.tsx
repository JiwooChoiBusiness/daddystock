"use client";

import { useEffect, useState } from "react";
import { typicalMoves, type Calib } from "@/lib/ml/prob";
import type { Explanation } from "@/lib/ml/explain";
import calibJson from "@/lib/ml/calib.json";

// 종목 차트 [ML] 카드: 5일 뒤 전망 한 줄 + 이유(모델이 실제로 무게를 둔 것) + 과거 10번 중 몇 번 + 오르면/내리면 보통 몇 %
const CALIB = calibJson as Calib;

type Grade = 1 | -1 | 0 | null;
export interface MlInfo {
  grade: Grade;
  basDd?: string;
  explain?: Explanation;
}

export function useMlGrade(code: string | null): MlInfo | null {
  const [state, setState] = useState<(MlInfo & { code: string }) | null>(null);
  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    fetch(`/api/ml/scores?code=${code}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((b: MlInfo) => !cancelled && setState({ code, grade: b.grade, basDd: b.basDd, explain: b.explain }))
      .catch(() => !cancelled && setState({ code, grade: null }));
    return () => {
      cancelled = true;
    };
  }, [code]);
  return state?.code === code ? state : null;
}

/** 차트 가로 띠용: 상위면 '오르면 보통' 가격, 주의면 '내리면 보통' 가격 (보통이면 없음) */
export function mlChartHint(ml: MlInfo | null, base: { sigma: number | null; close: number } | null): { dir: 1 | -1; price: number } | null {
  const g = ml?.grade;
  if ((g !== 1 && g !== -1) || !base?.sigma) return null;
  const m = typicalMoves(CALIB, base.sigma);
  return { dir: g, price: base.close * (1 + (g === 1 ? m.up : m.down)) };
}

const won = (v: number) => Math.round(v).toLocaleString("ko-KR");
const pct = (v: number) => `${v > 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)}%`;
const md = (dd?: string) => (dd ? `${Number(dd.slice(4, 6))}/${Number(dd.slice(6))}` : "");

export default function MlChartCard({ base, ml }: { base: { sigma: number | null; close: number } | null; ml: MlInfo | null }) {
  const g = ml?.grade;
  const e = ml?.explain;
  const moves = base?.sigma ? typicalMoves(CALIB, base.sigma) : null;
  const tone = g === 1 ? "text-up" : g === -1 ? "text-down" : "text-secondary";
  const arrow = g === 1 ? "▲" : g === -1 ? "▼" : "";

  return (
    <div className="mx-5 mt-2 rounded-xl bg-surface px-3.5 py-3 text-[13px] leading-relaxed text-secondary">
      {!ml ? (
        <div className="text-tertiary">…</div>
      ) : g == null ? (
        <div className="text-tertiary">이 종목은 ML 전망 대상이 아니에요 (거래대금 10억 미만 등)</div>
      ) : (
        <>
          <div className="flex items-baseline justify-between gap-2">
            <div className="text-[15px] font-semibold text-primary">
              5일 뒤 전망: <span className={tone}>{e?.headline ?? "…"}</span> {arrow && <span className={tone}>{arrow}</span>}
            </div>
            {ml.basDd && <span className="shrink-0 text-[11px] text-tertiary">{md(ml.basDd)} 마감 기준</span>}
          </div>
          {e?.reason && <p className="mt-1.5">{e.reason}</p>}
          {(e?.odds || moves) && (
            <p className="mt-1.5">
              {e?.odds}
              {moves && base && (
                <>
                  {e?.odds ? " " : ""}
                  오르면 보통 <span className="tabular text-up">{pct(moves.up)}</span>({won(base.close * (1 + moves.up))}원), 내리면{" "}
                  <span className="tabular text-down">{pct(moves.down)}</span>({won(base.close * (1 + moves.down))}원) 정도 움직였어요.
                </>
              )}
            </p>
          )}
          {e?.recent && <p className="mt-1.5 rounded-lg bg-base px-2.5 py-1.5 text-[12px]">{e.recent}</p>}
          <p className="mt-1.5 text-[11px] text-tertiary">과거 비슷한 종목들의 실제 결과로 계산한 참고용 전망이에요. 장 전체가 크게 움직이면 빗나갈 수 있어요.</p>
        </>
      )}
    </div>
  );
}
