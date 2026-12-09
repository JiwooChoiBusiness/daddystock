"use client";

import Link from "next/link";
import { useStorageValue } from "@/lib/hooks/useStorage";
import { useAutoRefresh } from "@/lib/hooks/useAutoRefresh";
import { EMPTY_RECENT, RECENT_KEY, type RecentData } from "@/lib/storage/recent";
import { EMPTY_WATCHLIST, WATCHLIST_KEY, type WatchlistItem } from "@/lib/storage/watchlist";
import { EMPTY_LEVELS, LEVELS_KEY, type LevelsMap } from "@/lib/storage/levels";
import WatchlistRow from "@/components/watchlist/WatchlistRow";
import PortfolioSummary from "@/components/watchlist/PortfolioSummary";
import { Suspense } from "react";
import TodayMarketCard from "@/components/home/TodayMarketCard";
import HomeTabs from "@/components/home/HomeTabs";

export default function HomePage() {
  const recent = useStorageValue<RecentData>(RECENT_KEY, EMPTY_RECENT);
  const watchlist = useStorageValue<WatchlistItem[]>(WATCHLIST_KEY, EMPTY_WATCHLIST);
  const levelsMap = useStorageValue<LevelsMap>(LEVELS_KEY, EMPTY_LEVELS);
  const recentOnly = recent.symbols.filter((s) => !watchlist.some((w) => w.symbol === s.symbol));

  // 장중 자동 새로고침: 관심종목 일봉 (1분, 탭이 보일 때만)
  useAutoRefresh(watchlist.map((w) => ({ symbol: w.symbol, interval: "1d" as const })));

  return (
    <main className="px-5 pt-6">
      {/* 마감 시황 (+ 홈에 게시한 대시보드가 있으면 [마감 시황] [대시보드…] 탭) */}
      <Suspense fallback={<TodayMarketCard />}>
        <HomeTabs />
      </Suspense>
      <h1 className="mt-7 text-2xl font-bold">관심종목</h1>

      {/* 가짜 검색바 — 탭하면 검색 화면으로 (토스 패턴) */}
      <Link
        href="/search"
        className="mt-4 flex h-12 items-center gap-2.5 rounded-2xl bg-surface px-4 text-[15px] text-tertiary"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        종목명 또는 코드 검색
      </Link>


      {watchlist.length > 0 && <PortfolioSummary watchlist={watchlist} levelsMap={levelsMap} />}

      {watchlist.length > 0 ? (
        <ul className="mt-3">
          {watchlist.map((item) => (
            <WatchlistRow key={item.symbol} item={item} />
          ))}
        </ul>
      ) : (
        <div className="mt-16 flex flex-col items-center gap-4 text-center">
          <div className="text-4xl">📈</div>
          <p className="text-[17px] font-semibold">관심 있는 종목을 추가해 보세요</p>
          <p className="text-[13px] text-secondary">
            검색에서 종목을 찾고 종목 화면의 ★을 눌러 등록할 수 있어요
          </p>
          <Link
            href="/search"
            className="mt-2 flex h-14 w-full max-w-xs items-center justify-center rounded-2xl bg-accent text-[16px] font-semibold text-white"
          >
            종목 검색하기
          </Link>
        </div>
      )}

      {recentOnly.length > 0 && (
        <section className="mt-12">
          <h2 className="text-[13px] font-medium text-secondary">최근 본 종목</h2>
          <ul className="mt-2">
            {recentOnly.map((s) => (
                <li key={s.symbol}>
                  <Link
                    href={`/stock/${encodeURIComponent(s.symbol)}`}
                    className="flex items-center justify-between py-3"
                  >
                    <span className="text-[15px] font-medium">{s.name}</span>
                    <span className="text-[13px] text-tertiary">{s.symbol}</span>
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      )}
    </main>
  );
}
