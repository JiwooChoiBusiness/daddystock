"use client";
// 홈 '내 리포트': 홈에 게시한 대시보드를 미리보기 카드로 (게시한 버전 화면을 줄여서). 누르면 전체 화면으로 열림.
// [순서 바꾸기]로 카드 위치 조정. 게시한 게 없으면 아무것도 안 보임
import Link from "next/link";
import { useEffect, useState } from "react";
import ReportThumb from "@/components/report/ReportThumb";
import type { HomeItem } from "@/lib/report/types";

export default function MyReports() {
  const [items, setItems] = useState<HomeItem[] | null>(null);
  const [arrange, setArrange] = useState(false);
  const [saving, setSaving] = useState(false);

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

  async function move(i: number, d: -1 | 1) {
    if (!items || saving) return;
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    setItems(next);
    setSaving(true);
    await fetch("/api/report/home", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order: next.map((x) => x.id) }) }).catch(() => {});
    setSaving(false);
  }

  if (!items?.length) return null;
  return (
    <section className="mt-9 pb-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-2xl font-bold">내 리포트</h2>
        {items.length > 1 && (
          <button onClick={() => setArrange((v) => !v)} className={`rounded-lg px-2.5 py-1 text-[13px] font-semibold ${arrange ? "bg-accent text-white" : "text-secondary hover:bg-surface"}`}>
            {arrange ? "완료" : "순서 바꾸기"}
          </button>
        )}
      </div>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {items.map((x, i) => (
          <li key={x.id} className="relative rounded-2xl bg-surface p-3">
            <Link href={`/reports/${x.id}/view`} className={`block ${arrange ? "pointer-events-none opacity-60" : ""}`}>
              <ReportThumb id={x.id} updated={x.ver} published />
              <div className="mt-2.5 truncate text-[15px] font-bold">{x.title}</div>
              {x.summary && <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-secondary">{x.summary}</p>}
            </Link>
            {arrange && (
              <div className="absolute inset-x-3 bottom-3 flex justify-end gap-1.5">
                <button onClick={() => move(i, -1)} disabled={i === 0 || saving} className="h-9 rounded-xl bg-elevated px-3 text-[13px] font-semibold shadow disabled:opacity-40" aria-label="앞으로">
                  ↑ 앞으로
                </button>
                <button onClick={() => move(i, 1)} disabled={i === items.length - 1 || saving} className="h-9 rounded-xl bg-elevated px-3 text-[13px] font-semibold shadow disabled:opacity-40" aria-label="뒤로">
                  ↓ 뒤로
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
