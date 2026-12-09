"use client";
// 홈 '내 리포트': 리포트 에이전트에서 홈에 게시한 대시보드들 (계정별, 게시한 버전, 내용 높이에 맞춤). 없으면 아무것도 안 보임
import Link from "next/link";
import { useEffect, useState } from "react";
import ReportFrame from "@/components/report/ReportFrame";
import { frameData } from "@/lib/report/frame";
import type { HomeItem, ReportView } from "@/lib/report/types";

const md = (dd?: string) => (dd && dd.length >= 8 ? `${Number(dd.slice(4, 6))}/${Number(dd.slice(6, 8))}` : "");

function Published({ item, showTitle }: { item: HomeItem; showTitle: boolean }) {
  const [view, setView] = useState<ReportView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/report/${item.id}/view?ver=published`, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(b.error?.message ?? "불러오지 못했어요");
        return b as ReportView;
      })
      .then((v) => alive && setView(v))
      .catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [item.id, item.ver]);

  async function refresh() {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/report/${item.id}/refresh`, { method: "POST" });
      if (r.ok) setView((await fetch(`/api/report/${item.id}/view?ver=published`, { cache: "no-store" }).then((x) => x.json())) as ReportView);
    } finally {
      setBusy(false);
    }
  }

  const basDd = view?.sources.map((s) => s.basDd ?? "").sort().at(0);
  const stale = !!view?.latest && !!basDd && basDd < view.latest;
  return (
    <div className="mt-3">
      <div className="flex items-center gap-1 text-[12px] text-tertiary">
        {showTitle && <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-primary">{item.title}</span>}
        <span className={showTitle ? "" : "ml-auto"}>{basDd ? `${md(basDd)} 기준` : ""}</span>
        <button onClick={refresh} disabled={busy || !view} className="flex items-center gap-1 rounded-lg px-2 py-1 font-semibold text-secondary hover:bg-surface disabled:opacity-50">
          {busy ? "받는 중…" : "새로고침"}
          {stale && !busy && <span className="h-1.5 w-1.5 rounded-full bg-up" />}
        </button>
        <Link href={`/reports/${item.id}`} className="rounded-lg px-2 py-1 font-semibold text-accent hover:bg-surface">
          편집
        </Link>
      </div>
      {error ? (
        <p className="py-8 text-center text-[13px] text-secondary">{error}</p>
      ) : !view ? (
        <div className="mt-1 h-80 animate-pulse rounded-2xl bg-surface" />
      ) : view.html ? (
        <ReportFrame html={view.html} data={frameData(view.title, view.sources)} autoHeight minHeight={320} className="mt-1 w-full overflow-hidden rounded-2xl" />
      ) : (
        <p className="py-8 text-center text-[13px] text-secondary">게시한 버전에 화면이 없어요</p>
      )}
    </div>
  );
}

export default function MyReports() {
  const [items, setItems] = useState<HomeItem[] | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/report/home", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((b: { items?: HomeItem[] }) => alive && setItems(b.items ?? []))
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, []);
  if (!items?.length) return null;
  return (
    <section className="mt-9 pb-4">
      <h2 className="text-2xl font-bold">내 리포트</h2>
      {items.map((it) => (
        <Published key={it.id} item={it} showTitle={items.length > 1} />
      ))}
    </section>
  );
}
