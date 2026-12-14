"use client";
// 홈 '유튜브에서 많이 나온 종목' — 고른 채널들이 최근 많이 얘기한 종목 3줄 (대형주 아닌 것 먼저). 전체(오늘 한 줄·뉴스·영상·편집)는 /feed
// 아직 모은 게 없으면 관리자에게만 보임
import Link from "next/link";
import { useEffect, useState } from "react";
import { pct, symbolOf, tone } from "@/lib/feed/view";
import type { FeedStock } from "@/components/feed/FeedView";

interface TeaserData {
  admin: boolean;
  configured: { youtube: boolean; news: boolean };
  hours: number;
  stocks: FeedStock[];
}

export default function FeedTeaser() {
  const [data, setData] = useState<TeaserData | null>(null);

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

  if (!data || (data.stocks.length === 0 && !data.admin)) return null;
  return (
    <section className="mt-8">
      <div className="flex items-end justify-between">
        <h2 className="text-xl font-bold">유튜브에서 많이 나온 종목</h2>
        <Link href="/feed" className="text-[14px] font-semibold text-accent">
          전체 보기 ›
        </Link>
      </div>
      <div className="mt-3 rounded-2xl bg-surface px-4 py-1">
        {data.stocks.length === 0 ? (
          <p className="py-3 text-[13px] text-secondary">
            관리자만 보여요 · 아직 모은 게 없어요.
            {!data.configured.youtube && " 유튜브 키를 넣으면 다음 수집 때부터 채워져요."}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {data.stocks.map((s) => {
              const lead = s.mentions.find((m) => m.reason);
              return (
                <li key={s.code}>
                  <Link href={`/stock/${symbolOf(s)}`} className="flex items-center gap-3 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold">{s.name}</span>
                      <span className="mt-0.5 block truncate text-[12px] text-tertiary">
                        채널 {s.channels}곳{lead?.reason ? ` · ${lead.reason}` : ""}
                      </span>
                    </span>
                    {s.chg != null && <span className={`tabular shrink-0 text-[14px] font-semibold ${tone(s.chg)}`}>{pct(s.chg)}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
