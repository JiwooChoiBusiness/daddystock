"use client";

import { useEffect, useState } from "react";
import type { SummaryKind, SummaryTicket } from "@/lib/assistant/summary";

const labels = { ai: "AI 종합 해석", automatic: "데이터 기반 자동 요약", unavailable: "분석 자료 부족" };

export default function SummaryStatus({ kind, ticket, busy, retrying, onRetry }: {
  kind: SummaryKind;
  ticket?: SummaryTicket;
  busy: boolean;
  retrying: boolean;
  onRetry: () => void;
}) {
  const [expired, setExpired] = useState(() => !!ticket && ticket.expiresAt <= Date.now());
  useEffect(() => {
    if (!ticket) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, ticket.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [ticket]);

  return (
    <div className="mb-1 mt-2 flex max-w-[92%] flex-wrap items-center justify-between gap-x-3 gap-y-1 pl-1">
      <span className="text-[12px] font-bold text-accent">{labels[kind]}</span>
      {kind === "automatic" && ticket && (!expired || retrying) && (
        <button type="button" onClick={onRetry} disabled={busy || retrying}
          aria-label="기존 분석 결과로 AI 심층 해석 재시도" aria-busy={retrying}
          title="기존 분석 결과로 15분 이내에 한 번 요청할 수 있어요"
          className="rounded-lg border border-subtle px-2.5 py-2 text-[12px] font-semibold text-secondary disabled:opacity-60">
          {retrying ? "기존 결과로 해석 중…" : "AI 심층 해석 재시도"}
        </button>
      )}
    </div>
  );
}
