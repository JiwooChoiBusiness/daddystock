"use client";
// 홈 '인플루언서·소식' (2026-12-14, 1단계): 고른 사람의 새 영상 요약·언급 종목 + 그 말이 맞았는지(언급 뒤 5거래일 수익률, 지수 대비) / 시장 소식
// [편집]: 홈에 볼 사람 고르기 + 다른 사람 요청하기 (관리자 화면 '요청' 탭에 모임). 말투는 가족끼리 — 공개 배포 때 바꾸기로 함
import Link from "next/link";
import { useEffect, useState } from "react";
import BottomSheet from "@/components/ui/BottomSheet";
import type { FeedItem, FeedRequest, Mention, SourceStats } from "@/lib/feed/types";

interface Person {
  id: string;
  name: string;
  desc: string;
  stats: SourceStats | null;
  items: Pick<FeedItem, "id" | "sourceId" | "url" | "title" | "publishedAt" | "status" | "summary" | "mentions">[];
}
interface News {
  id: string;
  title: string;
  url: string;
  press: string;
  publishedAt: number;
}
interface FeedData {
  configured: { youtube: boolean; news: boolean };
  admin: boolean;
  all: { id: string; name: string; desc: string }[];
  follow: string[];
  people: Person[];
  news: News[];
}

const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 10) / 10)}%`;
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary");
function ago(t: number, now: number) {
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 60) return `${m}분 전`;
  if (m < 24 * 60) return `${Math.round(m / 60)}시간 전`;
  const d = new Date(t + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}
const symbolOf = (m: Mention) => `${m.code}.${m.market === "KOSDAQ" ? "KQ" : "KS"}`;
const STANCE = { pos: "좋게 봤어요", neg: "안 좋게 봤어요", neu: "언급만" } as const;

/** 그 말이 맞았는지: 5거래일 뒤 방향이 말한 쪽과 같으면 맞음 */
function verdict(m: Mention): { text: string; ok: boolean | null } | null {
  const p = m.perf;
  if (!p) return null;
  if (p.r5 != null && m.stance !== "neu") {
    const ok = m.stance === "pos" ? p.r5 > 0 : p.r5 < 0;
    return { text: ok ? "맞았어요" : "빗나갔어요", ok };
  }
  if (p.r5 == null && p.rNow != null) return { text: "아직 5일 안 됨", ok: null };
  return null;
}

function MentionRow({ m }: { m: Mention }) {
  const v = verdict(m);
  const p = m.perf;
  const main = p?.r5 ?? p?.rNow;
  const idx = p?.r5 != null ? p.i5 : p?.iNow;
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">{m.name}</span>
        <span className="block truncate text-[12px] text-tertiary">
          <span className={m.stance === "pos" ? "text-up" : m.stance === "neg" ? "text-down" : ""}>{STANCE[m.stance]}</span>
          {m.reason ? ` · ${m.reason}` : ""}
        </span>
      </span>
      {main != null && (
        <span className="tabular shrink-0 text-right">
          <span className="block text-[13px]">
            <span className="text-tertiary">{p?.r5 != null ? "5일 뒤 " : "지금까지 "}</span>
            <span className={`font-bold ${tone(main)}`}>{pct(main)}</span>
          </span>
          <span className="block text-[11px] text-tertiary">
            {idx != null ? `${m.market === "KOSDAQ" ? "코스닥" : "코스피"} ${pct(idx)}` : ""}
            {v && <span className={`ml-1 font-semibold ${v.ok == null ? "" : v.ok ? "text-accent" : "text-secondary"}`}>{v.ok ? "✓ " : ""}{v.text}</span>}
          </span>
        </span>
      )}
    </>
  );
  return m.code ? (
    <Link href={`/stock/${symbolOf(m)}`} className="flex items-center gap-3 py-1.5">
      {body}
    </Link>
  ) : (
    <div className="flex items-center gap-3 py-1.5 opacity-70">{body}</div>
  );
}

function StatsLine({ s }: { s: SourceStats | null }) {
  if (!s || s.pos.n5 + s.neg.n5 === 0) return <p className="mt-0.5 text-[12px] text-tertiary">말한 종목이 그 뒤 어떻게 됐는지 기록하는 중이에요</p>;
  const parts: string[] = [];
  if (s.pos.n5) parts.push(`좋게 본 ${s.pos.n5}번 중 ${s.pos.up5}번 올랐어요 (평균 ${pct(s.pos.avg5)}, 지수 ${pct(s.pos.idx5)})`);
  if (s.neg.n5) parts.push(`안 좋게 본 ${s.neg.n5}번 중 ${s.neg.n5 - s.neg.up5}번 내렸어요`);
  return <p className="mt-0.5 text-[12px] text-secondary">5일 뒤 기준 · {parts.join(" · ")}</p>;
}

function PersonCard({ p, now }: { p: Person; now: number }) {
  const [more, setMore] = useState(false);
  const items = p.items.slice(0, more ? 4 : 2);
  return (
    <section className="rounded-2xl bg-surface px-4 py-3.5">
      <h3 className="text-[16px] font-bold">
        {p.name} <span className="text-[12px] font-normal text-tertiary">{p.desc}</span>
      </h3>
      <StatsLine s={p.stats} />
      {p.items.length === 0 ? (
        <p className="mt-3 text-[13px] text-tertiary">아직 모은 영상이 없어요</p>
      ) : (
        <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
          {items.map((it) => (
            <li key={it.id} className="py-2.5">
              <a href={it.url} target="_blank" rel="noopener noreferrer" className="block">
                <span className="line-clamp-2 text-[14px] font-semibold leading-snug">{it.title}</span>
                <span className="mt-0.5 block text-[11.5px] text-tertiary">유튜브 · {ago(it.publishedAt, now)}</span>
              </a>
              {it.status === "pending" ? (
                <p className="mt-1.5 text-[13px] text-tertiary">요약 중이에요…</p>
              ) : (
                <>
                  {it.summary && <p className="mt-1.5 text-[13.5px] leading-relaxed text-secondary">{it.summary}</p>}
                  {!!it.mentions?.length && (
                    <div className="mt-1.5 rounded-xl bg-base px-3 py-1">
                      {it.mentions.map((m) => (
                        <MentionRow key={m.code ?? m.name} m={m} />
                      ))}
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {p.items.length > 2 && (
        <button onClick={() => setMore(!more)} className="mt-1 text-[13px] font-semibold text-accent">
          {more ? "접기" : `영상 ${p.items.length - 2}개 더`}
        </button>
      )}
    </section>
  );
}

function EditSheet({ data, onSaved }: { data: FeedData; onSaved: (follow: string[]) => void }) {
  const [follow, setFollow] = useState<string[]>(data.follow);
  const [saving, setSaving] = useState(false);
  const [req, setReq] = useState({ name: "", link: "", memo: "" });
  const [sent, setSent] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mine, setMine] = useState<FeedRequest[]>([]);

  useEffect(() => {
    let alive = true;
    fetch("/api/feed/requests", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((b: { items?: FeedRequest[] }) => alive && setMine(b.items ?? []))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const toggle = (id: string) => setFollow((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id]));
  async function save() {
    setSaving(true);
    try {
      const r = await fetch("/api/feed", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ follow }) });
      if (r.ok) onSaved(((await r.json()) as { follow: string[] }).follow);
    } finally {
      setSaving(false);
    }
  }
  async function send() {
    setErr(null);
    setSent(null);
    const r = await fetch("/api/feed/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(req) });
    const b = (await r.json().catch(() => ({}))) as { item?: FeedRequest; error?: { message?: string } };
    if (!r.ok || !b.item) return setErr(b.error?.message ?? "보내지 못했어요");
    setMine((m) => [b.item!, ...m]);
    setSent(`${b.item.name} 요청을 보냈어요. 확인하고 넣어 드릴게요`);
    setReq({ name: "", link: "", memo: "" });
  }
  const STATUS = { pending: "기다리는 중", added: "추가됐어요", held: "보류" } as const;

  return (
    <div className="px-5 pb-4 pt-1">
      <p className="text-[13px] text-secondary">홈에 볼 사람을 골라 주세요. 고른 순서대로 보여요.</p>
      <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
        {data.all.map((s) => {
          const i = follow.indexOf(s.id);
          return (
            <li key={s.id}>
              <button onClick={() => toggle(s.id)} className="flex w-full items-center gap-3 py-2.5 text-left">
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${i >= 0 ? "bg-[var(--accent)] text-white" : "border border-[var(--border-subtle)] text-transparent"}`}>{i >= 0 ? i + 1 : "·"}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{s.name}</span>
                  <span className="block text-[12px] text-tertiary">{s.desc}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <button onClick={save} disabled={saving} className="mt-3 w-full rounded-xl bg-[var(--accent)] py-3 text-[15px] font-bold text-white disabled:opacity-50">
        {saving ? "저장 중…" : `${follow.length}명 저장`}
      </button>

      <h3 className="mt-6 text-[15px] font-bold">원하는 사람이 없나요?</h3>
      <p className="mt-0.5 text-[12.5px] text-secondary">요청하면 확인하고 목록에 넣어 드려요.</p>
      <div className="mt-2 space-y-2">
        <input value={req.name} onChange={(e) => setReq({ ...req, name: e.target.value })} placeholder="이름 (예: 채널 이름)" className="w-full rounded-xl bg-base px-3 py-2.5 text-[15px] outline-none" maxLength={40} />
        <input value={req.link} onChange={(e) => setReq({ ...req, link: e.target.value })} placeholder="유튜브 주소 (없어도 돼요)" className="w-full rounded-xl bg-base px-3 py-2.5 text-[15px] outline-none" maxLength={300} inputMode="url" />
        <input value={req.memo} onChange={(e) => setReq({ ...req, memo: e.target.value })} placeholder="한마디 (없어도 돼요)" className="w-full rounded-xl bg-base px-3 py-2.5 text-[15px] outline-none" maxLength={200} />
        <button onClick={send} disabled={req.name.trim().length < 2} className="w-full rounded-xl border border-[var(--accent)] py-2.5 text-[15px] font-bold text-accent disabled:opacity-40">
          요청 보내기
        </button>
        {sent && <p className="text-[13px] text-accent">{sent}</p>}
        {err && <p className="text-[13px] text-down">{err}</p>}
      </div>
      {mine.length > 0 && (
        <ul className="mt-3 space-y-1">
          {mine.map((r) => (
            <li key={r.id} className="flex justify-between text-[13px]">
              <span className="truncate">{r.name}</span>
              <span className={r.status === "added" ? "text-accent" : "text-tertiary"}>{STATUS[r.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function FeedSection() {
  const [data, setData] = useState<FeedData | null>(null);
  const [view, setView] = useState<"people" | "news">("people");
  const [editing, setEditing] = useState(false);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    fetch("/api/feed", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: FeedData | null) => alive && setData(b))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!data) return null;
  const empty = data.people.every((p) => p.items.length === 0) && data.news.length === 0;
  if (empty && !data.admin) return null; // 아직 모은 게 없으면 관리자에게만 보임

  async function reload(follow: string[]) {
    setEditing(false);
    const r = await fetch("/api/feed", { cache: "no-store" });
    if (r.ok) setData((await r.json()) as FeedData);
    else setData((d) => (d ? { ...d, follow } : d));
  }

  return (
    <section className="mt-8">
      <div className="flex items-end justify-between">
        <h2 className="text-xl font-bold">인플루언서·소식</h2>
        <button onClick={() => setEditing(true)} className="text-[14px] font-semibold text-accent">
          편집
        </button>
      </div>
      <div className="mt-3 flex gap-1 rounded-xl bg-surface p-1">
        {(
          [
            ["people", "인플루언서"],
            ["news", "시장 소식"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} onClick={() => setView(k)} className={`flex-1 rounded-lg py-1.5 text-[14px] font-semibold ${view === k ? "bg-fill text-primary" : "text-tertiary"}`}>
            {label}
          </button>
        ))}
      </div>

      {empty && data.admin && (
        <p className="mt-3 rounded-xl bg-surface px-4 py-3 text-[13px] text-secondary">
          관리자만 보여요 · 아직 모은 게 없어요.{" "}
          {(() => {
            const miss = [!data.configured.youtube && "유튜브", !data.configured.news && "네이버"].filter(Boolean).join("·");
            return miss ? `${miss} 키를 넣으면 다음 수집 때부터 채워져요.` : "다음 수집을 기다리는 중이에요.";
          })()}
        </p>
      )}

      {view === "people" ? (
        <div className="mt-3 space-y-3">
          {data.people.length === 0 && <p className="text-[13px] text-tertiary">편집에서 볼 사람을 골라 주세요</p>}
          {data.people.map((p) => (
            <PersonCard key={p.id} p={p} now={now} />
          ))}
        </div>
      ) : (
        <ul className="mt-3 divide-y divide-[var(--border-subtle)] rounded-2xl bg-surface px-4">
          {data.news.length === 0 && <li className="py-4 text-[13px] text-tertiary">아직 모은 소식이 없어요</li>}
          {data.news.map((n) => (
            <li key={n.id}>
              <a href={n.url} target="_blank" rel="noopener noreferrer" className="block py-3">
                <span className="line-clamp-2 text-[14.5px] font-semibold leading-snug">{n.title}</span>
                <span className="mt-0.5 block text-[11.5px] text-tertiary">
                  {n.press} · {ago(n.publishedAt, now)}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}

      <BottomSheet open={editing} onClose={() => setEditing(false)} title="인플루언서 편집">
        {editing && <EditSheet data={data} onSaved={reload} />}
      </BottomSheet>
    </section>
  );
}
