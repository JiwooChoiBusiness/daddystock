"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getRecent, type RecentSymbol } from "@/lib/storage/recent";

export default function HomePage() {
  const [recentSymbols, setRecentSymbols] = useState<RecentSymbol[]>([]);

  useEffect(() => {
    setRecentSymbols(getRecent().symbols);
  }, []);

  return (
    <main className="px-5 pt-6">
      <h1 className="text-2xl font-bold">관심종목</h1>

      {/* 가짜 검색바 — 탭하면 검색 화면으로 (토스 패턴) */}
      <Link
        href="/search"
        className="mt-4 flex h-12 items-center gap-2.5 rounded-2xl bg-surface px-4 text-[15px] text-tertiary"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        종목명 또는 심볼 검색
      </Link>

      {/* 관심종목 (M3에서 구현) — 지금은 빈 상태 */}
      <div className="mt-16 flex flex-col items-center gap-4 text-center">
        <div className="text-4xl">📈</div>
        <p className="text-[17px] font-semibold">관심 있는 종목을 추가해 보세요</p>
        <p className="text-[13px] text-secondary">
          검색에서 종목을 찾고 ☆을 눌러 등록할 수 있어요
        </p>
        <Link
          href="/search"
          className="mt-2 flex h-14 w-full max-w-xs items-center justify-center rounded-2xl bg-accent text-[16px] font-semibold text-white"
        >
          종목 검색하기
        </Link>
      </div>

      {recentSymbols.length > 0 && (
        <section className="mt-14">
          <h2 className="text-[13px] font-medium text-secondary">최근 본 종목</h2>
          <ul className="mt-2">
            {recentSymbols.map((s) => (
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
