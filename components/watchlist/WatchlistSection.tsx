"use client";
// 관심종목 + 최근 본 종목 (검색 탭에서 입력 전에 보여줌 — 2026-12-10 홈에서 옮김)
import Link from "next/link";
import { useStorageValue } from "@/lib/hooks/useStorage";
import { useAutoRefresh } from "@/lib/hooks/useAutoRefresh";
import { EMPTY_RECENT, RECENT_KEY, type RecentData } from "@/lib/storage/recent";
import { EMPTY_WATCHLIST, WATCHLIST_KEY, type WatchlistItem } from "@/lib/storage/watchlist";
import { EMPTY_LEVELS, LEVELS_KEY, type LevelsMap } from "@/lib/storage/levels";
import WatchlistRow from "./WatchlistRow";
import PortfolioSummary from "./PortfolioSummary";

export default function WatchlistSection({ onSearch }: { onSearch?: () => void }) {
  const recent = useStorageValue<RecentData>(RECENT_KEY, EMPTY_RECENT);
  const watchlist = useStorageValue<WatchlistItem[]>(WATCHLIST_KEY, EMPTY_WATCHLIST);
  const levelsMap = useStorageValue<LevelsMap>(LEVELS_KEY, EMPTY_LEVELS);
  const recentOnly = recent.symbols.filter((s) => !watchlist.some((w) => w.symbol === s.symbol));

  // 장중 자동 새로고침: 관심종목 일봉 (1분, 탭이 보일 때만)
  useAutoRefresh(watchlist.map((w) => ({ symbol: w.symbol, interval: "1d" as const })));

  return (
    <>
      <section className="mt-7">
        <h2 className="text-2xl font-bold">관심종목</h2>
        {watchlist.length > 0 && <PortfolioSummary watchlist={watchlist} levelsMap={levelsMap} />}
        {watchlist.length > 0 ? (
          <ul className="mt-3">
            {watchlist.map((item) => (
              <WatchlistRow key={item.symbol} item={item} />
            ))}
          </ul>
        ) : (
          <div className="mt-10 flex flex-col items-center gap-3 text-center">
            <div className="text-4xl">📈</div>
            <p className="text-[17px] font-semibold">관심 있는 종목을 추가해 보세요</p>
            <p className="text-[13px] text-secondary">위 검색창에서 종목을 찾고 종목 화면의 ★을 눌러 등록할 수 있어요</p>
            {onSearch && (
              <button onClick={onSearch} className="mt-2 flex h-12 w-full max-w-xs items-center justify-center rounded-2xl bg-accent text-[15px] font-semibold text-white">
                종목 검색하기
              </button>
            )}
          </div>
        )}
      </section>

      {recentOnly.length > 0 && (
        <section className="mt-10 pb-4">
          <h2 className="text-[13px] font-medium text-secondary">최근 본 종목</h2>
          <ul className="mt-2">
            {recentOnly.map((s) => (
              <li key={s.symbol}>
                <Link href={`/stock/${encodeURIComponent(s.symbol)}`} className="flex items-center justify-between py-3">
                  <span className="text-[15px] font-medium">{s.name}</span>
                  <span className="text-[13px] text-tertiary">{s.symbol}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
