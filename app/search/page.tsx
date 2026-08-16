"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { SearchResult } from "@/lib/types";
import { hasHangul, searchKrx } from "@/lib/krx/search";
import { addRecentSearch, addRecentSymbol, getRecent, removeRecentSearch } from "@/lib/storage/recent";

export default function SearchPage() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  useEffect(() => {
    inputRef.current?.focus();
    setRecentSearches(getRecent().searches);
  }, []);

  // 300ms 디바운스 검색: 한글 → KRX 로컬 인덱스, 그 외 → 야후 프록시
  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        let found: SearchResult[];
        if (hasHangul(query)) {
          found = await searchKrx(query);
        } else {
          const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
          const body = await res.json();
          if (!res.ok) throw new Error(body?.error?.message ?? "검색이 잠시 안 돼요");
          found = body.results;
        }
        setResults(found);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "검색이 잠시 안 돼요");
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  function goToStock(r: SearchResult) {
    addRecentSearch(q.trim());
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
            placeholder="종목명 또는 심볼 (삼성전자, AAPL)"
            className="w-full bg-transparent text-[15px] outline-none placeholder:text-tertiary"
            autoCapitalize="none"
            autoCorrect="off"
          />
          {q && (
            <button onClick={() => setQ("")} className="shrink-0 text-tertiary" aria-label="지우기">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm3.5 12.1-1.4 1.4L12 13.4l-2.1 2.1-1.4-1.4 2.1-2.1-2.1-2.1 1.4-1.4 2.1 2.1 2.1-2.1 1.4 1.4-2.1 2.1 2.1 2.1Z" />
              </svg>
            </button>
          )}
        </div>
        <button onClick={() => router.back()} className="shrink-0 text-[15px] text-secondary">
          취소
        </button>
      </div>

      {/* 입력 전: 최근 검색 */}
      {!q.trim() && recentSearches.length > 0 && (
        <section className="mt-6">
          <h2 className="text-[13px] font-medium text-secondary">최근 검색</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {recentSearches.map((s) => (
              <span key={s} className="flex items-center gap-1.5 rounded-full bg-surface px-3.5 py-2 text-[13px]">
                <button onClick={() => setQ(s)}>{s}</button>
                <button
                  onClick={() => {
                    removeRecentSearch(s);
                    setRecentSearches(getRecent().searches);
                  }}
                  className="text-tertiary"
                  aria-label={`${s} 삭제`}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* 결과 */}
      <section className="mt-4">
        {loading && (
          <div className="flex flex-col gap-3 pt-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-surface" />
            ))}
          </div>
        )}
        {!loading && error && (
          <p className="pt-6 text-center text-[14px] text-secondary">{error}</p>
        )}
        {!loading && !error && q.trim() && results.length === 0 && (
          <p className="pt-6 text-center text-[14px] text-secondary">
            &lsquo;{q.trim()}&rsquo; 검색 결과가 없어요
          </p>
        )}
        <ul>
          {results.map((r) => (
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
      </section>
    </main>
  );
}
