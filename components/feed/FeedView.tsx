"use client";
// '인플루언서·소식' 화면 (/feed). 2026-12-15 종목 중심으로 바꿈 — 오늘 한 줄 → 많이 나온 종목(채널 수 순, 대형주는 한 줄로) → 같은 얘기끼리 묶은 뉴스 → 최근 영상 → 채널 성적
// 예전(사람별 카드 + 좋게/안 좋게)은 한눈에 안 들어오고 판단이 거의 다 '언급만'이었음. [편집]: 볼 채널 고르기 + 다른 채널 요청 (관리자 '요청' 탭). 말투는 가족끼리 — 공개 배포 때 바꾸기로 함
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import BottomSheet from "@/components/ui/BottomSheet";
import type { FeedRequest, MentionPerf } from "@/lib/feed/types";
import { ago, pct, spreadBySource, symbolOf, tone } from "@/lib/feed/view";

interface BMention {
  sourceId: string;
  source: string;
  itemId: string;
  title: string;
  url: string;
  at: number;
  reason?: string;
  perf?: MentionPerf;
}
export interface FeedStock {
  code: string;
  name: string;
  market: "KOSPI" | "KOSDAQ";
  channels: number;
  big: boolean;
  chg: number | null;
  mentions: BMention[];
}
interface NewsLite {
  id: string;
  title: string;
  url: string;
  press: string;
  publishedAt: number;
}
interface Video {
  id: string;
  source: string;
  url: string;
  title: string;
  short?: string;
  publishedAt: number;
  status: "pending" | "done" | "failed";
  summary?: string;
  mentions: { name: string; code?: string; market?: "KOSPI" | "KOSDAQ"; reason?: string }[];
}
interface FeedData {
  configured: { youtube: boolean; news: boolean };
  admin: boolean;
  guest?: boolean; // 3분 체험 — 공개용 안내 문구를 더 붙임
  all: { id: string; name: string; desc: string }[];
  follow: string[];
  updatedAt: number | null;
  basDd: string | null;
  digest: { headline: string; at: number } | null;
  board: { hours: number; stocks: FeedStock[] };
  topics: { title: string; items: NewsLite[] }[];
  news: NewsLite[];
  newsCount: number;
  videos: Video[];
  scores: { id: string; name: string; n5: number; up5: number; avg5: number; idx5: number }[];
}

const H = 3600_000;
export const ddLabel = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6, 8))}`;
function clock(t: number) {
  const d = new Date(t + 9 * H);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}
const Chevron = ({ open }: { open: boolean }) => <span className={`shrink-0 text-[15px] text-tertiary transition-transform ${open ? "rotate-90" : ""}`}>›</span>;

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="shrink-0 whitespace-nowrap text-[17px] font-bold">{title}</h2>
        {note && <span className="min-w-0 truncate text-[12px] text-tertiary">{note}</span>}
      </div>
      {children}
    </section>
  );
}

function PerfText({ p }: { p?: MentionPerf }) {
  const v = p?.r5 ?? p?.rNow;
  if (v == null) return null;
  return (
    <span className="tabular shrink-0 text-[12px]">
      <span className="text-tertiary">{p?.r5 != null ? "5일 뒤 " : "그 뒤 "}</span>
      <span className={`font-semibold ${tone(v)}`}>{pct(v)}</span>
    </span>
  );
}

/** 종목 한 줄 — 누르면 어느 채널이 무슨 얘기를 했는지 (영상 링크) + 차트 보기 */
export function StockRow({ s, now }: { s: FeedStock; now: number }) {
  const [open, setOpen] = useState(false);
  const lead = s.mentions.find((m) => m.reason);
  return (
    <li>
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 py-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold">{s.name}</span>
          <span className="block truncate text-[12.5px] text-tertiary">
            채널 {s.channels}곳{lead?.reason ? ` · ${lead.reason}` : ""}
          </span>
        </span>
        {s.chg != null && <span className={`tabular shrink-0 text-[14px] font-semibold ${tone(s.chg)}`}>{pct(s.chg)}</span>}
        <Chevron open={open} />
      </button>
      {open && (
        <div className="mb-3 rounded-xl bg-base px-3">
          <ul className="divide-y divide-[var(--border-subtle)]">
            {s.mentions.map((m) => (
              <li key={m.itemId} className="py-2.5">
                <a href={m.url} target="_blank" rel="noopener noreferrer" className="block">
                  <span className="block text-[12px] text-tertiary">
                    {m.source} · {ago(m.at, now)}
                  </span>
                  <span className="block text-[14px] font-semibold leading-snug">{m.title}</span>
                </a>
                {(m.reason || m.perf) && (
                  <span className="mt-0.5 flex items-center justify-between gap-2 text-[12.5px] text-secondary">
                    <span className="min-w-0 truncate">{m.reason ?? ""}</span>
                    <PerfText p={m.perf} />
                  </span>
                )}
              </li>
            ))}
          </ul>
          <Link href={`/stock/${symbolOf(s)}`} className="block border-t border-[var(--border-subtle)] py-2.5 text-[13px] font-semibold text-accent">
            {s.name} 차트 보기 ›
          </Link>
        </div>
      )}
    </li>
  );
}

/** 대형주(시총 상위)는 어느 시황에나 나와서 한 줄로 접어 둠 */
function BigRow({ stocks, now }: { stocks: FeedStock[]; now: number }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 py-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] text-tertiary">늘 나오는 대형주</span>
          <span className="block truncate text-[14px] text-secondary">{stocks.map((s) => `${s.name} ${s.channels}곳`).join(" · ")}</span>
        </span>
        <Chevron open={open} />
      </button>
      {open && (
        <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
          {stocks.map((s) => (
            <StockRow key={s.code} s={s} now={now} />
          ))}
        </ul>
      )}
    </li>
  );
}

function TopicRow({ t, now }: { t: FeedData["topics"][number]; now: number }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 py-3 text-left">
        <span className="min-w-0 flex-1 text-[14.5px] font-semibold leading-snug">{t.title}</span>
        <span className="shrink-0 text-[12px] text-tertiary">기사 {t.items.length}개</span>
        <Chevron open={open} />
      </button>
      {open && (
        <ul className="mb-3 divide-y divide-[var(--border-subtle)] rounded-xl bg-base px-3">
          {t.items.map((n) => (
            <NewsRow key={n.id} n={n} now={now} />
          ))}
        </ul>
      )}
    </li>
  );
}

function NewsRow({ n, now }: { n: NewsLite; now: number }) {
  return (
    <li>
      <a href={n.url} target="_blank" rel="noopener noreferrer" className="block py-2.5">
        <span className="line-clamp-2 text-[14px] leading-snug">{n.title}</span>
        <span className="mt-0.5 block text-[11.5px] text-tertiary">
          {n.press} · {ago(n.publishedAt, now)}
        </span>
      </a>
    </li>
  );
}

function VideoRow({ v, now }: { v: Video; now: number }) {
  const [open, setOpen] = useState(false);
  const names = v.mentions.filter((m) => m.code).map((m) => m.name);
  return (
    <li>
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 py-2.5 text-left">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14.5px] font-semibold">{v.short ?? v.title}</span>
          <span className="mt-0.5 block truncate text-[12px] text-tertiary">
            {v.source} · {ago(v.publishedAt, now)}
            {names.length ? ` · ${names.join(", ")}` : ""}
          </span>
        </span>
        <Chevron open={open} />
      </button>
      {open && (
        <div className="mb-3 rounded-xl bg-base px-3 py-2.5">
          {v.status === "pending" ? <p className="text-[13px] text-tertiary">요약 중이에요…</p> : v.summary && <p className="text-[13.5px] leading-relaxed text-secondary">{v.summary}</p>}
          {v.mentions.some((m) => m.code) && (
            <ul className="mt-2 space-y-1">
              {v.mentions
                .filter((m) => m.code)
                .map((m) => (
                  <li key={m.code}>
                    <Link href={`/stock/${symbolOf(m)}`} className="flex gap-2 text-[13px]">
                      <span className="shrink-0 font-semibold text-accent">{m.name}</span>
                      <span className="min-w-0 truncate text-secondary">{m.reason ?? ""}</span>
                    </Link>
                  </li>
                ))}
            </ul>
          )}
          {v.short && <p className="mt-2 text-[12px] leading-snug text-tertiary">원래 제목: {v.title}</p>}
          <a href={v.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-[13px] font-semibold text-accent">
            유튜브에서 보기 ↗
          </a>
        </div>
      )}
    </li>
  );
}

const card = "rounded-2xl bg-surface px-4";
// py-1: 마지막 줄을 펼쳤을 때 안쪽 상자(mb-3)가 카드 둥근 모서리에 붙어 깨져 보이던 것 — 아래 여백 4+12 = 옆 여백 16
const list = `mt-2 divide-y divide-[var(--border-subtle)] ${card} py-1`;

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
      <p className="text-[13px] text-secondary">볼 채널을 골라 주세요. 고른 채널 영상으로 종목을 모아요.</p>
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
        {saving ? "저장 중…" : `${follow.length}개 저장`}
      </button>

      <h3 className="mt-6 text-[15px] font-bold">원하는 채널이 없나요?</h3>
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

export default function FeedView() {
  const [data, setData] = useState<FeedData | null>(null);
  const [editing, setEditing] = useState(false);
  const [moreStocks, setMoreStocks] = useState(false);
  const [moreVideos, setMoreVideos] = useState(false);
  const [otherVideos, setOtherVideos] = useState(false);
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

  async function reload(follow: string[]) {
    setEditing(false);
    const r = await fetch("/api/feed", { cache: "no-store" });
    if (r.ok) setData((await r.json()) as FeedData);
    else setData((d) => (d ? { ...d, follow } : d));
  }

  const empty = !data || (data.videos.length === 0 && data.topics.length === 0 && data.news.length === 0);
  const main = data?.board.stocks.filter((s) => !s.big) ?? [];
  const big = data?.board.stocks.filter((s) => s.big) ?? [];
  const withStock = spreadBySource(data?.videos.filter((v) => v.mentions.some((m) => m.code)) ?? []);
  const others = data?.videos.filter((v) => !v.mentions.some((m) => m.code)) ?? [];

  return (
    <main className="px-5 pb-28 pt-6">
      <div className="flex items-end justify-between">
        <h1 className="text-2xl font-bold">인플루언서·소식</h1>
        {data && (
          <button onClick={() => setEditing(true)} className="text-[14px] font-semibold text-accent">
            편집
          </button>
        )}
      </div>
      <p className="mt-1 text-[13px] text-tertiary">
        {data?.updatedAt ? `${clock(data.updatedAt)} 기준 · 최근 영상 ${data.videos.length}개 · 오늘 기사 ${data.newsCount}개` : "유튜브 채널과 뉴스에서 무슨 얘기가 나왔는지 모아 봐요"}
      </p>
      {!data ? (
        <p className="py-10 text-center text-[14px] text-tertiary">불러오는 중…</p>
      ) : (
        <>
          {empty && !data.admin && <p className="mt-3 rounded-xl bg-surface px-4 py-3 text-[13px] text-secondary">아직 모은 영상이 없어요. 곧 채워져요.</p>}
          {empty && data.admin && (
            <p className="mt-3 rounded-xl bg-surface px-4 py-3 text-[13px] text-secondary">
              관리자만 보여요 · 아직 모은 게 없어요. {!data.configured.youtube ? "유튜브 키를 넣으면 다음 수집 때부터 채워져요." : "다음 수집을 기다리는 중이에요."}
            </p>
          )}

          {data.guest && <p className="mt-3 text-[12.5px] leading-relaxed text-tertiary">영상 요약과 종목 정리는 AI가 했어요. 실제 영상 내용과 다를 수 있어요.</p>}

          {data.digest && (
            <section className="mt-4 rounded-2xl bg-surface px-4 py-3.5">
              <h2 className="text-[12.5px] font-semibold text-tertiary">오늘 한 줄</h2>
              <p className="mt-1 text-[15px] leading-relaxed">{data.digest.headline}</p>
            </section>
          )}

          <Section title="많이 나온 종목" note={`${data.board.hours <= 24 ? "최근 하루" : "최근 사흘"}${data.basDd ? ` · 등락 ${ddLabel(data.basDd)} 마감` : ""}`}>
            {main.length + big.length === 0 ? (
              <p className={`mt-2 ${card} py-3 text-[13px] text-tertiary`}>최근 사흘 동안 종목 얘기가 없었어요</p>
            ) : (
              <ul className={list}>
                {main.slice(0, moreStocks ? 20 : 6).map((s) => (
                  <StockRow key={s.code} s={s} now={now} />
                ))}
                {main.length > 6 && (
                  <li>
                    <button onClick={() => setMoreStocks(!moreStocks)} className="w-full py-2.5 text-left text-[13px] font-semibold text-accent">
                      {moreStocks ? "접기" : `종목 ${main.length - 6}개 더`}
                    </button>
                  </li>
                )}
                {big.length > 0 && <BigRow stocks={big} now={now} />}
              </ul>
            )}
          </Section>

          <Section title="오늘 뉴스" note={data.topics.length ? "같은 얘기는 한 줄로" : undefined}>
            <ul className={list}>
              {data.topics.map((t) => (
                <TopicRow key={t.title} t={t} now={now} />
              ))}
              {!data.topics.length && data.news.map((n) => <NewsRow key={n.id} n={n} now={now} />)}
              {!data.topics.length && !data.news.length && <li className="py-3 text-[13px] text-tertiary">아직 모은 소식이 없어요</li>}
            </ul>
          </Section>

          <Section title="최근 영상" note="눌러서 요약 보기">
            <ul className={list}>
              {withStock.slice(0, moreVideos ? 40 : 8).map((v) => (
                <VideoRow key={v.id} v={v} now={now} />
              ))}
              {withStock.length > 8 && (
                <li>
                  <button onClick={() => setMoreVideos(!moreVideos)} className="w-full py-2.5 text-left text-[13px] font-semibold text-accent">
                    {moreVideos ? "접기" : `영상 ${withStock.length - 8}개 더`}
                  </button>
                </li>
              )}
              {others.length > 0 && (
                <li>
                  <button onClick={() => setOtherVideos(!otherVideos)} className="flex w-full items-center gap-3 py-2.5 text-left text-[13px] text-tertiary">
                    <span className="flex-1">종목 얘기 없거나 요약 중인 영상 {others.length}개</span>
                    <Chevron open={otherVideos} />
                  </button>
                </li>
              )}
              {otherVideos && others.map((v) => <VideoRow key={v.id} v={v} now={now} />)}
              {data.videos.length === 0 && <li className="py-3 text-[13px] text-tertiary">아직 모은 영상이 없어요</li>}
            </ul>
          </Section>

          {data.scores.length > 0 ? (
            <Section title="채널 성적" note="말한 종목, 5거래일 뒤">
              <ul className={list}>
                {data.scores.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-semibold">{s.name}</span>
                      <span className="block text-[12px] text-tertiary">
                        {s.n5}개 중 {s.up5}개 올랐어요
                      </span>
                    </span>
                    <span className="tabular shrink-0 text-right">
                      <span className={`block text-[14px] font-semibold ${tone(s.avg5)}`}>평균 {pct(s.avg5)}</span>
                      <span className="block text-[11.5px] text-tertiary">같은 때 지수 {pct(s.idx5)}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {data.guest && <p className="mt-2 text-[12.5px] leading-relaxed text-tertiary">종목을 10번 이상 말한 채널만 보여 드려요. 과거 결과는 앞으로를 보장하지 않아요.</p>}
            </Section>
          ) : data.guest ? null : (
            <p className="mt-6 text-[12.5px] leading-relaxed text-tertiary">채널마다 말한 종목이 그 뒤 어떻게 됐는지는 5거래일이 지나면 여기 모여요.</p>
          )}

          <BottomSheet open={editing} onClose={() => setEditing(false)} title="채널 편집">
            {editing && <EditSheet data={data} onSaved={reload} />}
          </BottomSheet>
        </>
      )}
    </main>
  );
}
