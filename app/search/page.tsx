"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { SearchResult } from "@/lib/types";
import { hasHangul, searchKrx } from "@/lib/krx/search";
import { useStorageValue } from "@/lib/hooks/useStorage";
import WatchlistSection from "@/components/watchlist/WatchlistSection";
import {
  EMPTY_RECENT,
  RECENT_KEY,
  addRecentSearch,
  addRecentSymbol,
  removeRecentSearch,
  type RecentData,
} from "@/lib/storage/recent";

interface ResultsFor {
  query: string;
  items: SearchResult[];
}
interface ErrorFor {
  query: string;
  message: string;
}

export default function SearchPage() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ResultsFor | null>(null);
  const [fetchError, setFetchError] = useState<ErrorFor | null>(null);
  const recent = useStorageValue<RecentData>(RECENT_KEY, EMPTY_RECENT);

  // 검색 탭은 관심종목도 보여주는 곳이라, 들어올 때 키보드를 띄우지 않음 (입력창을 누르면 검색)

  const query = q.trim();

  // 300ms 디바운스 검색: 한글·숫자 종목코드 → KRX 로컬 인덱스, 그 외(영문) → 야후 프록시
  useEffect(() => {
    if (!query) return;
    // 느린 이전 쿼리 응답이 최신 결과를 덮어쓰지 않도록 (stale 응답 무시)
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        let items: SearchResult[];
        if (hasHangul(query) || /^\d{4,6}$/.test(query)) {
          items = await searchKrx(query);
        } else {
          const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
          const body = await res.json();
          if (!res.ok) throw new Error(body?.error?.message ?? "검색이 잠시 안 돼요");
          items = body.results;
        }
        if (stale) return;
        setResults({ query, items });
        setFetchError(null);
      } catch (e) {
        if (stale) return;
        setFetchError({ query, message: e instanceof Error ? e.message : "검색이 잠시 안 돼요" });
      }
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query]);

  // 렌더 시점 파생: 현재 입력에 대한 결과/에러/로딩
  const items = results?.query === query ? results.items : null;
  const errorMessage = fetchError?.query === query ? fetchError.message : null;
  const searching = !!query && items === null && errorMessage === null;

  function goToStock(r: SearchResult) {
    addRecentSearch(query);
    addRecentSymbol(r.symbol, r.name);
    router.push(`/stock/${encodeURIComponent(r.symbol)}`);
  }

  return (
    <main className="px-5 pt-4">
      <div className="flex items-center gap-3">
        <div className="flex h-12 flex-1 items-center gap-2.5 rounded-2xl bg-surface px-4">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-tertiary">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="종목명 또는 코드 (삼성전자, 005930)"
            className="w-full bg-transparent text-[15px] outline-none placeholder:text-tertiary"
            autoCapitalize="none"
            autoCorrect="off"
          />
          {q && (
            <button onClick={() => setQ("")} className="-my-3 -mr-2 shrink-0 p-3 text-tertiary" aria-label="지우기">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm3.5 12.1-1.4 1.4L12 13.4l-2.1 2.1-1.4-1.4 2.1-2.1-2.1-2.1 1.4-1.4 2.1 2.1 2.1-2.1 1.4 1.4-2.1 2.1 2.1 2.1Z" />
              </svg>
            </button>
          )}
        </div>
        {q && (
          <button
            onClick={() => {
              setQ("");
              inputRef.current?.blur();
            }}
            className="h-12 shrink-0 px-2 text-[15px] text-secondary"
          >
            취소
          </button>
        )}
      </div>

      {/* 입력 전: 최근 검색 */}
      {!query && recent.searches.length > 0 && (
        <section className="mt-6">
          <h2 className="text-[13px] font-medium text-secondary">최근 검색</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {recent.searches.map((s) => (
              <span key={s} className="flex items-center gap-0.5 rounded-full bg-surface pl-3.5 pr-1 text-[13px]">
                <button onClick={() => setQ(s)} className="py-2.5">
                  {s}
                </button>
                <button
                  onClick={() => removeRecentSearch(s)}
                  className="px-2.5 py-2.5 text-tertiary"
                  aria-label={`${s} 삭제`}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* 입력 전: 관심종목 · 최근 본 종목 (홈에서 옮겨 옴) */}
      {!query && <WatchlistSection onSearch={() => inputRef.current?.focus()} />}

      {/* 결과 */}
      <section className="mt-4">
        {searching && (
          <div className="flex flex-col gap-3 pt-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-surface" />
            ))}
          </div>
        )}
        {errorMessage && <p className="pt-6 text-center text-[14px] text-secondary">{errorMessage}</p>}
        {query && items?.length === 0 && (
          <div className="pt-6 text-center">
            <p className="text-[14px] text-secondary">&lsquo;{query}&rsquo; 검색 결과가 없어요</p>
            {hasHangul(query) && (
              <p className="mt-1.5 text-[13px] text-tertiary">
                해외 종목은 영문 이름이나 심볼로 검색해 주세요 (예: 테슬라 → TSLA)
              </p>
            )}
          </div>
        )}
        {query && items && (
          <ul>
            {items.map((r) => (
              <li key={r.symbol}>
                <button
                  onClick={() => goToStock(r)}
                  className="flex w-full items-center justify-between py-3.5 text-left"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-semibold">{r.name}</span>
                      <span className="shrink-0 rounded-md border border-subtle px-1.5 py-0.5 text-[11px] text-secondary">
                        {r.exchange}
                      </span>
                      {r.type === "ETF" && (
                        <span className="shrink-0 rounded-md border border-subtle px-1.5 py-0.5 text-[11px] text-secondary">
                          ETF
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[13px] text-tertiary">{r.symbol}</div>
                  </div>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-tertiary">
                    <path d="m9 6 6 6-6 6" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
