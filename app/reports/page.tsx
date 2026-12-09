"use client";
// 리포트 목록 — 워크스페이스(이름만 있는 묶음) 칩 + 실제 화면 썸네일 카드. 지금은 관리자만.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import ReportThumb from "@/components/report/ReportThumb";
import type { ReportListItem } from "@/lib/report/types";

const stamp = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const ALL = "";

export default function ReportsPage() {
  const router = useRouter();
  const [items, setItems] = useState<ReportListItem[] | null>(null);
  const [workspaces, setWorkspaces] = useState<string[]>([]);
  const [ws, setWs] = useState<string>(ALL);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<string | null>(null); // 카드 메뉴 열린 대시보드
  const [wsMenu, setWsMenu] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/report", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(b.error?.message ?? "불러오지 못했어요");
        return b as { items: ReportListItem[]; workspaces: string[] };
      })
      .then((b) => {
        if (!alive) return;
        setItems(b.items);
        setWorkspaces(b.workspaces ?? []);
      })
      .catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, []);

  const shown = useMemo(() => (items ?? []).filter((x) => ws === ALL || x.ws === ws), [items, ws]);

  async function create() {
    if (busy) return;
    setBusy(true);
    const r = await fetch("/api/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ws ? { ws } : {}) });
    const b = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) router.push(`/reports/${b.id}`);
    else setError(b.error?.message ?? "만들지 못했어요");
  }

  async function wsCall(method: "POST" | "PATCH" | "DELETE", body: object) {
    const r = await fetch("/api/report/workspaces", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const b = await r.json().catch(() => ({}));
    if (r.ok) setWorkspaces(b.workspaces ?? []);
    return r.ok;
  }

  async function addWs() {
    const name = prompt("새 워크스페이스 이름 (예: 시장, 내 종목, 아버지용)")?.trim();
    if (name && (await wsCall("POST", { name }))) setWs(name);
  }
  async function renameWs() {
    setWsMenu(false);
    const to = prompt("새 이름", ws)?.trim();
    if (!to || to === ws) return;
    if (await wsCall("PATCH", { from: ws, to })) {
      setItems((l) => (l ?? []).map((x) => (x.ws === ws ? { ...x, ws: to } : x)));
      setWs(to);
    }
  }
  async function removeWs() {
    setWsMenu(false);
    if (!confirm(`'${ws}' 워크스페이스를 지울까요? 안의 대시보드는 지워지지 않고 '전체'에 남아요.`)) return;
    if (await wsCall("DELETE", { name: ws })) {
      setItems((l) => (l ?? []).map((x) => (x.ws === ws ? { ...x, ws: undefined } : x)));
      setWs(ALL);
    }
  }

  async function move(id: string, to: string) {
    setMenu(null);
    const r = await fetch(`/api/report/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ws: to }) });
    if (r.ok) setItems((l) => (l ?? []).map((x) => (x.id === id ? { ...x, ws: to || undefined } : x)));
  }

  async function remove(id: string, title: string) {
    setMenu(null);
    if (!confirm(`'${title}' 대시보드를 지울까요? 버전까지 모두 지워지고 되돌릴 수 없어요.`)) return;
    await fetch(`/api/report/${id}`, { method: "DELETE" });
    setItems((l) => (l ?? []).filter((x) => x.id !== id));
  }

  return (
    <main className="px-5 pt-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">리포트</h1>
          <p className="mt-1 text-[13px] text-secondary">대화로 나만의 대시보드를 만들고 고쳐요. 고칠 때마다 버전으로 남아요.</p>
        </div>
        {!error && (
          <button onClick={create} disabled={busy} className="h-10 shrink-0 rounded-xl bg-accent px-4 text-[14px] font-semibold text-white disabled:opacity-50">
            새 대시보드
          </button>
        )}
      </div>

      {!error && (
        <div className="mt-4 flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
          {[ALL, ...workspaces].map((w) => (
            <button
              key={w || "all"}
              onClick={() => setWs(w)}
              className={`h-9 shrink-0 rounded-full px-3.5 text-[13px] font-semibold ${ws === w ? "bg-fill text-primary" : "bg-surface text-secondary"}`}
            >
              {w || "전체"}
              <span className="ml-1 text-[11.5px] font-normal text-tertiary">{(items ?? []).filter((x) => !w || x.ws === w).length}</span>
            </button>
          ))}
          <button onClick={addWs} className="h-9 shrink-0 rounded-full px-3 text-[13px] text-tertiary hover:bg-surface" aria-label="워크스페이스 추가">
            + 워크스페이스
          </button>
          {ws && (
            <div className="relative shrink-0">
              <button onClick={() => setWsMenu((v) => !v)} className="h-9 rounded-full px-2.5 text-[15px] text-tertiary hover:bg-surface" aria-label="워크스페이스 메뉴">
                ⋯
              </button>
              {wsMenu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setWsMenu(false)} />
                  <div className="absolute right-0 z-20 mt-1 w-40 rounded-xl border border-subtle bg-elevated p-1 text-[13px] shadow-lg">
                    <button onClick={renameWs} className="block w-full rounded-lg px-2.5 py-2 text-left hover:bg-surface">
                      이름 바꾸기
                    </button>
                    <button onClick={removeWs} className="block w-full rounded-lg px-2.5 py-2 text-left text-down hover:bg-surface">
                      워크스페이스 지우기
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {error ? (
        <p className="mt-10 text-center text-[14px] text-secondary">{error}</p>
      ) : !items ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-72 animate-pulse rounded-2xl bg-surface" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <div className="mt-12 flex flex-col items-center gap-3 text-center">
          <p className="text-[16px] font-semibold">{ws ? `'${ws}'에 대시보드가 없어요` : "아직 만든 대시보드가 없어요"}</p>
          <p className="text-[13px] text-secondary">예: &ldquo;코스피 3개월 지수와 외국인 수급 대시보드 만들어 줘&rdquo;</p>
          <button onClick={create} disabled={busy} className="mt-2 h-12 w-full max-w-xs rounded-2xl bg-accent text-[15px] font-semibold text-white disabled:opacity-50">
            {ws ? `'${ws}'에 새 대시보드` : "첫 대시보드 만들기"}
          </button>
        </div>
      ) : (
        <ul className="mt-3 grid gap-3 pb-4 sm:grid-cols-2">
          {shown.map((x) => (
            <li key={x.id} className="relative rounded-2xl bg-surface p-3">
              <Link href={`/reports/${x.id}`} className="block">
                <ReportThumb id={x.id} updated={x.updated} />
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md bg-[rgba(43,196,138,0.14)] px-1.5 py-0.5 text-[11px] font-semibold text-[#2bc48a]">대시보드</span>
                  {x.published ? <span className="rounded-md bg-accent-bg px-1.5 py-0.5 text-[11px] font-semibold text-accent">홈 게시 V{x.published}</span> : null}
                  {x.ws && ws === ALL && <span className="rounded-md bg-fill px-1.5 py-0.5 text-[11px] text-secondary">{x.ws}</span>}
                </div>
                <div className="mt-1.5 truncate pr-8 text-[15px] font-bold">{x.title}</div>
                {x.summary && <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-secondary">{x.summary}</p>}
                <div className="mt-1.5 text-[11.5px] text-tertiary">
                  {stamp(x.updated)} · 버전 {x.versions}개
                </div>
              </Link>
              <button onClick={() => setMenu((m) => (m === x.id ? null : x.id))} className="absolute bottom-3 right-3 rounded-lg px-2 py-1 text-[15px] text-tertiary hover:bg-fill" aria-label="대시보드 메뉴">
                ⋯
              </button>
              {menu === x.id && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(null)} />
                  <div className="absolute bottom-11 right-3 z-20 w-52 rounded-xl border border-subtle bg-elevated p-1 text-[13px] shadow-lg">
                    <p className="px-2.5 pb-1 pt-1.5 text-[11.5px] text-tertiary">워크스페이스로 옮기기</p>
                    {[ALL, ...workspaces].map((w) => (
                      <button
                        key={w || "all"}
                        onClick={() => move(x.id, w)}
                        disabled={(x.ws ?? "") === w}
                        className="block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-surface disabled:text-tertiary"
                      >
                        {w || "전체(워크스페이스 없음)"}
                        {(x.ws ?? "") === w && " ✓"}
                      </button>
                    ))}
                    <div className="my-1 border-t border-subtle" />
                    <button onClick={() => remove(x.id, x.title)} className="block w-full rounded-lg px-2.5 py-2 text-left text-down hover:bg-surface">
                      지우기
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
