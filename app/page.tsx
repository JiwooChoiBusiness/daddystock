"use client";
// 홈: 마감 시황 + 내 리포트(홈에 게시한 대시보드) + 인플루언서·소식 (2026-12-14). 관심종목·최근 본 종목은 검색 탭으로 옮김 (2026-12-10)
import TodayMarketCard from "@/components/home/TodayMarketCard";
import MyReports from "@/components/home/MyReports";
import FeedSection from "@/components/home/FeedSection";

export default function HomePage() {
  return (
    <main className="px-5 pt-6">
      <h1 className="text-2xl font-bold">마감 시황</h1>
      <div className="mt-3">
        <TodayMarketCard hideTitle />
      </div>
      <MyReports />
      <FeedSection />
    </main>
  );
}
