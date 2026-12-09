"use client";
// 리포트 목록 (1단계: 단순 목록 — 워크스페이스·카드 썸네일은 2단계). 지금은 관리자만.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ReportListItem } from "@/lib/report/types";

const stamp = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export default function ReportsPage() {
  const router = useRouter();
  const [items, setItems] = useState<ReportListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/report", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(b.error?.message ?? "불러오지 못했어요");
        return b.items as ReportListItem[];
      })
      .then((list) => alive && setItems(list))
      .catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, []);

  async function create() {
    if (busy) return;
    setBusy(true);
    const r = await fetch("/api/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const b = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) router.push(`/reports/${b.id}`);
    else setError(b.error?.message ?? "만들지 못했어요");
  }

  async function remove(id: string, title: string) {
    if (!confirm(`'${title}' 대시보드를 지울까요? 버전까지 모두 지워져요.`)) return;
    await fetch(`/api/report/${id}`, { method: "DELETE" });
    setItems((l) => (l ?? []).filter((x) => x.id !== id));
  }

  return (
    <main className="px-5 pt-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">리포트</h1>
        {!error && (
          <button onClick={create} disabled={busy} className="h-10 rounded-xl bg-accent px-4 text-[14px] font-semibold text-white disabled:opacity-50">
            새 대시보드
          </button>
        )}
      </div>
      <p className="mt-1 text-[13px] text-secondary">대화로 나만의 대시보드를 만들고 고쳐요. 고칠 때마다 버전으로 남아요.</p>

      {error ? (
        <p className="mt-10 text-center text-[14px] text-secondary">{error}</p>
      ) : !items ? (
        <div className="mt-5 space-y-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-surface" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="mt-14 flex flex-col items-center gap-3 text-center">
          <p className="text-[16px] font-semibold">아직 만든 대시보드가 없어요</p>
          <p className="text-[13px] text-secondary">예: &ldquo;코스피 3개월 지수와 외국인 수급 대시보드 만들어 줘&rdquo;</p>
          <button onClick={create} disabled={busy} className="mt-2 h-12 w-full max-w-xs rounded-2xl bg-accent text-[15px] font-semibold text-white disabled:opacity-50">
            첫 대시보드 만들기
          </button>
        </div>
      ) : (
        <ul className="mt-5 space-y-2">
          {items.map((x) => (
            <li key={x.id} className="flex items-start gap-2 rounded-2xl bg-surface p-4">
              <Link href={`/reports/${x.id}`} className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-semibold">{x.title}</div>
                {x.summary && <p className="mt-1 line-clamp-2 text-[13px] text-secondary">{x.summary}</p>}
                <div className="mt-1.5 text-[11.5px] text-tertiary">
                  {stamp(x.updated)} · 버전 {x.versions}개
                </div>
              </Link>
              <button onClick={() => remove(x.id, x.title)} className="shrink-0 rounded-lg px-2 py-1 text-[12px] text-tertiary hover:bg-fill">
                지우기
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
