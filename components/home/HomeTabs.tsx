"use client";
// 홈 위쪽: 게시한 대시보드가 있으면 [마감 시황] [대시보드…] 탭 (계정별). 없으면 마감 시황 카드만 (지금 모습 그대로)
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import TodayMarketCard from "./TodayMarketCard";
import ReportFrame from "@/components/report/ReportFrame";
import { frameData } from "@/lib/report/frame";
import type { HomeItem, ReportView } from "@/lib/report/types";

const md = (dd?: string) => (dd && dd.length >= 8 ? `${Number(dd.slice(4, 6))}/${Number(dd.slice(6, 8))}` : "");

function HomeDashboard({ id }: { id: string }) {
  const [view, setView] = useState<ReportView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/report/${id}/view?ver=published`, { cache: "no-store" })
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
  }, [id]);

  async function refresh() {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/report/${id}/refresh`, { method: "POST" });
      if (r.ok) {
        const v = await fetch(`/api/report/${id}/view?ver=published`, { cache: "no-store" }).then((x) => x.json());
        setView(v as ReportView);
      }
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="py-10 text-center text-[13px] text-secondary">{error}</p>;
  if (!view) return <div className="h-80 animate-pulse rounded-2xl bg-surface" />;
  const basDd = view.sources.map((s) => s.basDd ?? "").sort().at(0);
  const stale = !!view.latest && !!basDd && basDd < view.latest;
  return (
    <div>
      <div className="flex items-center justify-end gap-1 text-[12px] text-tertiary">
        {basDd && <span>{md(basDd)} 기준</span>}
        <button onClick={refresh} disabled={busy} className="flex items-center gap-1 rounded-lg px-2 py-1 font-semibold text-secondary hover:bg-surface disabled:opacity-50">
          {busy ? "받는 중…" : "새로고침"}
          {stale && !busy && <span className="h-1.5 w-1.5 rounded-full bg-up" />}
        </button>
        <Link href={`/reports/${id}`} className="rounded-lg px-2 py-1 font-semibold text-accent hover:bg-surface">
          편집
        </Link>
      </div>
      {view.html ? (
        <ReportFrame html={view.html} data={frameData(view.title, view.sources)} autoHeight minHeight={320} className="mt-1 w-full overflow-hidden rounded-2xl" />
      ) : (
        <p className="py-10 text-center text-[13px] text-secondary">게시한 버전에 화면이 없어요</p>
      )}
    </div>
  );
}

export default function HomeTabs() {
  const router = useRouter();
  const params = useSearchParams();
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

  if (!items || items.length === 0) return <TodayMarketCard />;
  const want = params.get("view");
  const tab = items.some((x) => x.id === want) ? want! : "market";
  const go = (t: string) => router.replace(t === "market" ? "/" : `/?view=${t}`, { scroll: false });

  return (
    <section>
      <div className="flex rounded-xl bg-surface p-1" role="tablist">
        {[{ id: "market", title: "마감 시황" }, ...items].map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => go(x.id)}
            className={`h-9 min-w-0 flex-1 truncate rounded-lg px-2 text-[13.5px] font-semibold ${tab === x.id ? "bg-base text-primary shadow-sm" : "text-tertiary"}`}
          >
            {x.title}
          </button>
        ))}
      </div>
      <div className="mt-2">{tab === "market" ? <TodayMarketCard inTab /> : <HomeDashboard key={tab} id={tab} />}</div>
    </section>
  );
}
