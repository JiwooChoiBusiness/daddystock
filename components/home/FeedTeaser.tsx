"use client";
// 홈 '인플루언서 최근 언급' — 고른 사람들의 최근 종목 언급 3줄 + 그 말이 맞았는지. 전체(영상 요약·시장 소식·편집)는 /feed
// 아직 모은 게 없으면 관리자에게만 보임
import Link from "next/link";
import { useEffect, useState } from "react";
import { ago, pct, STANCE, symbolOf, tone, verdict, type HomeRow } from "@/lib/feed/view";
import type { Mention } from "@/lib/feed/types";

interface TeaserData {
  admin: boolean;
  configured: { youtube: boolean; news: boolean };
  rows: HomeRow[];
}

function Perf({ m }: { m: Mention }) {
  const p = m.perf;
  const main = p?.r5 ?? p?.rNow;
  const v = verdict(m);
  if (main == null) return null;
  return (
    <span className="tabular shrink-0 text-right">
      <span className="block text-[13px]">
        <span className="text-tertiary">{p?.r5 != null ? "5일 뒤 " : "지금까지 "}</span>
        <span className={`font-bold ${tone(main)}`}>{pct(main)}</span>
      </span>
      {v && <span className={`block text-[11.5px] font-semibold ${v.ok == null ? "text-tertiary" : v.ok ? "text-accent" : "text-secondary"}`}>{v.ok ? "✓ " : ""}{v.text}</span>}
    </span>
  );
}

function Row({ r, now }: { r: HomeRow; now: number }) {
  const sub = (
    <span className="mt-0.5 block truncate text-[12px] text-tertiary">
      {r.person} · {ago(r.at, now)}
    </span>
  );
  if (r.kind === "video")
    return (
      <a href={r.url} target="_blank" rel="noopener noreferrer" className="block py-2.5">
        <span className="line-clamp-1 text-[14.5px] font-semibold">{r.title}</span>
        {sub}
      </a>
    );
  const m = r.mention;
  return (
    <Link href={`/stock/${symbolOf(m)}`} className="flex items-center gap-3 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">
          {m.name} <span className={`text-[12.5px] font-normal ${m.stance === "pos" ? "text-up" : "text-down"}`}>{STANCE[m.stance]}</span>
        </span>
        {sub}
      </span>
      <Perf m={m} />
    </Link>
  );
}

export default function FeedTeaser() {
  const [data, setData] = useState<TeaserData | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    fetch("/api/feed?view=home", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: TeaserData | null) => alive && setData(b))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!data || (data.rows.length === 0 && !data.admin)) return null;
  return (
    <section className="mt-8">
      <div className="flex items-end justify-between">
        <h2 className="text-xl font-bold">인플루언서 최근 언급</h2>
        <Link href="/feed" className="text-[14px] font-semibold text-accent">
          전체 보기 ›
        </Link>
      </div>
      <div className="mt-3 rounded-2xl bg-surface px-4 py-1">
        {data.rows.length === 0 ? (
          <p className="py-3 text-[13px] text-secondary">
            관리자만 보여요 · 아직 모은 게 없어요.
            {!data.configured.youtube && " 유튜브 키를 넣으면 다음 수집 때부터 채워져요."}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {data.rows.map((r) => (
              <li key={r.key}>
                <Row r={r} now={now} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
