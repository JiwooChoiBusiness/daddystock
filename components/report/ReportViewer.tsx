"use client";
// 홈 '내 리포트' 카드를 누르면 열리는 보기 화면 — 게시한 버전을 전체 화면으로 (새로고침 · 내보내기 · 편집)
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import ReportFrame from "./ReportFrame";
import { buildDoc, fontCss, frameData, loadChartJs, loadFonts, printPdf, readTheme } from "@/lib/report/frame";
import type { ReportView } from "@/lib/report/types";

const md = (dd?: string) => (dd && dd.length >= 8 ? `${Number(dd.slice(4, 6))}/${Number(dd.slice(6, 8))}` : "");

export default function ReportViewer({ id }: { id: string }) {
  const router = useRouter();
  const [view, setView] = useState<ReportView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/report/${id}/view?ver=published`, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(b.error?.message ?? "열지 못했어요");
        return b as ReportView;
      })
      .then((v) => alive && setView(v))
      .catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(t);
  }, [notice]);

  const data = useMemo(() => (view ? frameData(view.title, view.sources) : null), [view]);
  const basDd = view?.sources.map((s) => s.basDd ?? "").sort().at(0);
  const stale = !!view?.latest && !!basDd && basDd < view.latest;

  async function refresh() {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/report/${id}/refresh`, { method: "POST" });
      if (!r.ok) throw new Error();
      setView((await fetch(`/api/report/${id}/view?ver=published`, { cache: "no-store" }).then((x) => x.json())) as ReportView);
      setNotice("데이터를 새로 받았어요");
    } catch {
      setNotice("새로고침하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    setMenu(false);
    if (!view?.html || !data) return;
    const [cj, fonts] = await Promise.all([loadChartJs().catch(() => ""), loadFonts()]);
    const url = URL.createObjectURL(new Blob([buildDoc(view.html, data, readTheme(), cj, fontCss(fonts))], { type: "text/html;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${view.title.replace(/[\\/:*?"<>|]/g, "_") || "대시보드"}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function pdf() {
    setMenu(false);
    if (!view?.html || !data) return;
    setNotice("PDF 준비 중… 인쇄 창에서 'PDF로 저장'을 고르세요");
    await printPdf(view.html, data, () => setNotice("이 기기에서 인쇄 창이 열리지 않았어요. PC에서 해 주세요"));
  }

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-base pt-[env(safe-area-inset-top)]">
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-subtle px-2">
        <button onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))} aria-label="뒤로" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-secondary hover:bg-surface">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m15 5-7 7 7 7" />
          </svg>
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[15px] font-bold">{view?.title ?? ""}</h1>
          {view && (
            <div className="text-[11.5px] text-tertiary">
              {basDd ? `${md(basDd)} 기준` : ""}
              {view.ver ? ` · V${view.ver}` : ""}
            </div>
          )}
        </div>
        <button onClick={refresh} disabled={busy || !view} className="relative flex h-9 shrink-0 items-center rounded-xl px-2.5 text-[12.5px] font-semibold text-secondary hover:bg-surface disabled:opacity-50">
          {busy ? "받는 중…" : "새로고침"}
          {stale && !busy && <span className="absolute right-1 top-1.5 h-1.5 w-1.5 rounded-full bg-up" />}
        </button>
        <div className="relative">
          <button onClick={() => setMenu((v) => !v)} disabled={!view?.html} className="flex h-9 shrink-0 items-center rounded-xl px-2.5 text-[12.5px] font-semibold text-secondary hover:bg-surface disabled:opacity-50">
            내보내기
          </button>
          {menu && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
              <div className="absolute right-0 z-20 mt-1 w-56 rounded-xl border border-subtle bg-elevated p-1 text-[13px] shadow-lg">
                <button onClick={download} className="block w-full rounded-lg px-2.5 py-2.5 text-left hover:bg-surface">
                  <span className="font-semibold">HTML 파일</span>
                  <span className="block text-[11.5px] text-tertiary">데이터·차트가 든 파일 하나</span>
                </button>
                <button onClick={pdf} className="block w-full rounded-lg px-2.5 py-2.5 text-left hover:bg-surface">
                  <span className="font-semibold">PDF</span>
                  <span className="block text-[11.5px] text-tertiary">인쇄 창에서 &lsquo;PDF로 저장&rsquo; (A4 가로)</span>
                </button>
              </div>
            </>
          )}
        </div>
        <Link href={`/reports/${id}`} className="flex h-9 shrink-0 items-center rounded-xl px-2.5 text-[12.5px] font-semibold text-accent hover:bg-surface">
          편집
        </Link>
      </header>
      <div className="min-h-0 flex-1">
        {error ? (
          <p className="p-10 text-center text-[14px] text-secondary">{error}</p>
        ) : !view || !data ? (
          <div className="h-full animate-pulse bg-surface" />
        ) : view.html ? (
          <ReportFrame html={view.html} data={data} className="h-full w-full" />
        ) : (
          <p className="p-10 text-center text-[14px] text-secondary">게시한 버전에 화면이 없어요</p>
        )}
      </div>
      {notice && (
        <div className="pointer-events-none fixed inset-x-0 bottom-8 z-[70] flex justify-center px-5">
          <div className="rounded-xl bg-elevated px-4 py-2.5 text-[13px] shadow-lg">{notice}</div>
        </div>
      )}
    </div>
  );
}
