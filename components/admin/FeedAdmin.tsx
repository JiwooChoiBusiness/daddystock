"use client";
// 관리자 '요청' 탭 — 인플루언서 요청을 한곳에 (추가·보류) + 인플루언서 목록 관리 (채널 확인·고치기, 기본·사용 켜고 끄기, 직접 추가) + 키 상태
import { useState } from "react";
import type { FeedRequest, FeedSource, SourceStats } from "@/lib/feed/types";

export interface FeedAdminData {
  configured: { youtube: boolean; news: boolean };
  requests: FeedRequest[];
  sources: (FeedSource & { videos: number; pending: number; failed: number; mentions: number; lastVideo: number | null; stats: SourceStats | null })[];
  news: { count: number; last: number | null };
}

const when = (t: number) => {
  const d = new Date(t + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
const channelFrom = (link?: string) => link?.match(/\/channel\/(UC[\w-]{22})/)?.[1];
const STATUS = { pending: "대기", added: "추가함", held: "보류" } as const;

async function post(body: unknown): Promise<string | null> {
  const r = await fetch("/api/admin/feed", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (r?.ok) return null;
  const b = (await r?.json().catch(() => null)) as { error?: { message?: string } } | null;
  return b?.error?.message ?? "실패했어요";
}

export default function FeedAdmin({ data, reload }: { data: FeedAdminData; reload: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ id: string; channelId: string } | null>(null);
  const [add, setAdd] = useState({ name: "", query: "", channelId: "", desc: "" });

  async function run(body: unknown) {
    setBusy(true);
    setErr(null);
    const e = await post(body);
    setBusy(false);
    if (e) setErr(e);
    else reload();
    return !e;
  }
  const pending = data.requests.filter((r) => r.status === "pending");
  const done = data.requests.filter((r) => r.status !== "pending").slice(0, 10);
  const btn = "rounded-lg px-2.5 py-1 text-[12.5px] font-semibold disabled:opacity-40";

  return (
    <div className="space-y-6">
      <p className="text-secondary">
        유튜브 키 <b className={data.configured.youtube ? "text-accent" : "text-down"}>{data.configured.youtube ? "있음" : "없음"}</b> · 소식(구글 뉴스, 키 없음) {data.news.count}개{data.news.last ? ` (마지막 ${when(data.news.last)})` : ""}
      </p>
      {err && <p className="text-down">{err}</p>}

      <section>
        <h3 className="text-[15px] font-bold">요청 {pending.length ? <span className="text-accent">{pending.length}</span> : null}</h3>
        {pending.length === 0 && <p className="py-3 text-tertiary">기다리는 요청이 없어요</p>}
        <ul className="divide-y divide-[var(--border-subtle)]">
          {pending.map((r) => (
            <li key={r.id} className="py-2.5">
              <div className="text-[11.5px] text-tertiary">
                {r.who.name} · {when(r.at)}
              </div>
              <div className="text-[14px] font-semibold">{r.name}</div>
              {r.link && (
                <a href={r.link} target="_blank" rel="noopener noreferrer" className="block truncate text-[12.5px] text-accent">
                  {r.link}
                </a>
              )}
              {r.memo && <div className="text-[12.5px] text-secondary">“{r.memo}”</div>}
              <div className="mt-1.5 flex gap-1.5">
                <button disabled={busy} onClick={() => run({ action: "request", id: r.id, status: "added", addAs: { name: r.name, query: r.name, channelId: channelFrom(r.link) } })} className={`${btn} bg-accent text-white`}>
                  목록에 추가
                </button>
                <button disabled={busy} onClick={() => run({ action: "request", id: r.id, status: "held" })} className={`${btn} bg-surface text-secondary`}>
                  보류
                </button>
              </div>
            </li>
          ))}
        </ul>
        {done.length > 0 && (
          <ul className="mt-2 space-y-1 text-[12.5px] text-tertiary">
            {done.map((r) => (
              <li key={r.id} className="flex justify-between gap-2">
                <span className="truncate">
                  {r.name} <span className="text-[11.5px]">({r.who.name} · {when(r.at)})</span>
                </span>
                <button disabled={busy} onClick={() => run({ action: "request", id: r.id, status: "pending" })} className="shrink-0">
                  {STATUS[r.status]} · 되돌리기
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="text-[15px] font-bold">인플루언서 {data.sources.length}명</h3>
        <ul className="mt-0.5 space-y-0.5 text-[12px] text-tertiary">
          <li>
            <b className="font-semibold text-secondary">기본</b> 켜면 모든 사람의 인플루언서 화면에 처음부터 보여요. 볼 채널을 직접 고른 사람은 고른 대로 보여요.
          </li>
          <li>
            <b className="font-semibold text-secondary">사용</b> 끄면 영상을 더 모으지 않고, 누구 화면에도 안 나와요.
          </li>
          <li>
            <b className="font-semibold text-secondary">채널</b> 이름으로 한 번 찾아 둬요. 다른 채널이 잡혔으면 ‘채널 고치기’에서 채널 id(UC로 시작)를 넣어요.
          </li>
        </ul>
        <ul className="mt-1 divide-y divide-[var(--border-subtle)]">
          {data.sources.map((s) => (
            <li key={s.id} className={`py-2.5 ${s.active ? "" : "opacity-50"}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[14px] font-semibold">{s.name}</span>
                <span className="flex shrink-0 gap-1">
                  <button disabled={busy} onClick={() => run({ action: "source", id: s.id, isDefault: !s.isDefault })} className={`${btn} ${s.isDefault ? "bg-accent text-white" : "bg-surface text-tertiary"}`}>
                    기본
                  </button>
                  <button disabled={busy} onClick={() => run({ action: "source", id: s.id, active: !s.active })} className={`${btn} ${s.active ? "bg-accent text-white" : "bg-surface text-tertiary"}`}>
                    사용
                  </button>
                </span>
              </div>
              <div className="text-[12.5px] text-secondary">
                {s.channelId ? (
                  <a href={`https://www.youtube.com/channel/${s.channelId}`} target="_blank" rel="noopener noreferrer" className="text-accent">
                    {s.channelTitle ?? s.channelId}
                  </a>
                ) : (
                  <span className="text-tertiary">채널 아직 안 찾음 (검색어 “{s.query}”)</span>
                )}{" "}
                ·{" "}
                <button onClick={() => setEdit(edit?.id === s.id ? null : { id: s.id, channelId: s.channelId ?? "" })} className="text-tertiary underline">
                  채널 고치기
                </button>
              </div>
              <div className="tabular text-[12px] text-tertiary">
                영상 {s.videos} · 요약 대기 {s.pending}
                {s.failed ? ` · 실패 ${s.failed}` : ""} · 종목 언급 {s.mentions}
                {s.lastVideo ? ` · 마지막 ${when(s.lastVideo)}` : ""}
                {s.stats && s.stats.n5 ? ` · 말한 종목 5일 뒤 ${s.stats.n5}개 중 ${s.stats.up5}개 오름` : ""}
              </div>
              {edit?.id === s.id && (
                <div className="mt-1.5 flex gap-1.5">
                  <input value={edit.channelId} onChange={(e) => setEdit({ ...edit, channelId: e.target.value.trim() })} placeholder="UC로 시작하는 채널 id" className="min-w-0 flex-1 rounded-lg bg-surface px-2.5 py-1.5 text-[13px] outline-none" />
                  <button disabled={busy || !edit.channelId} onClick={async () => (await run({ action: "source", id: s.id, channelId: edit.channelId })) && setEdit(null)} className={`${btn} bg-accent text-white`}>
                    저장
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="text-[15px] font-bold">직접 추가</h3>
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <input value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} placeholder="화면 이름" className="rounded-lg bg-surface px-2.5 py-2 text-[13px] outline-none" />
          <input value={add.desc} onChange={(e) => setAdd({ ...add, desc: e.target.value })} placeholder="한 줄 소개" className="rounded-lg bg-surface px-2.5 py-2 text-[13px] outline-none" />
          <input value={add.query} onChange={(e) => setAdd({ ...add, query: e.target.value })} placeholder="유튜브 검색어 (없으면 이름)" className="rounded-lg bg-surface px-2.5 py-2 text-[13px] outline-none" />
          <input value={add.channelId} onChange={(e) => setAdd({ ...add, channelId: e.target.value.trim() })} placeholder="채널 id (알면)" className="rounded-lg bg-surface px-2.5 py-2 text-[13px] outline-none" />
        </div>
        <button
          disabled={busy || add.name.trim().length < 2}
          onClick={async () => (await run({ action: "source", ...add, channelId: add.channelId || undefined })) && setAdd({ name: "", query: "", channelId: "", desc: "" })}
          className={`${btn} mt-1.5 bg-accent text-white`}
        >
          추가
        </button>
      </section>
    </div>
  );
}
