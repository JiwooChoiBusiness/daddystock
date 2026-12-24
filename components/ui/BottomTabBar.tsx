"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import GuestBar from "@/components/auth/GuestBar";
import { useMe } from "@/lib/hooks/useIsAdmin";

// 리포트 탭: 로그인한 누구나 (2026-12-10 전체 공개)
const REPORT_TAB = {
  href: "/reports",
  label: "리포트",
  icon: (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
      <path d="M8 16v-4M12 16V8M16 16v-6" />
    </svg>
  ),
};

const TABS = [
  {
    href: "/",
    label: "홈",
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 10.5 12 3l9 7.5" />
        <path d="M5 9.5V21h14V9.5" />
      </svg>
    ),
  },
  {
    href: "/movers",
    label: "연속",
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 17l5-5 4 4 8-8" />
        <path d="M15 8h5v5" />
      </svg>
    ),
  },
  {
    href: "/search",
    label: "검색",
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
    ),
  },
  {
    // 전체: 실험실·설정 (2026-12-10 — 설정 칸을 '전체'로)
    href: "/more",
    label: "전체",
    match: ["/more", "/settings", "/lab", "/paper", "/admin", "/feed"],
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
];

export default function BottomTabBar() {
  const pathname = usePathname();
  const { loggedIn } = useMe();
  if (pathname === "/login" || pathname === "/tour") return null; // 로그인·소개 화면엔 탭 없음
  const tabs = loggedIn ? [...TABS.slice(0, 3), REPORT_TAB, TABS[3]] : TABS;

  return (
    // 탭바 아래(폰 제스처 바·브라우저 바 자리)에도 화면이 그려지는 폰에선 스크롤한 내용이 그 띠로 비쳐 보였음 (2026-12-15)
    // → 배경을 불투명하게, 아래로 화면 밖까지 같은 색을 이어 붙임 (fixed라 스크롤 길이엔 영향 없음)
    <nav data-embed-hide className="fixed inset-x-0 bottom-0 z-40 border-t border-subtle bg-base after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[50vh] after:bg-base">
      <GuestBar />
      <div className="mx-auto flex max-w-3xl items-stretch pb-[env(safe-area-inset-bottom)]">
        {tabs.map((tab) => {
          const prefixes: string[] = (tab as { match?: string[] }).match ?? [tab.href];
          const active = tab.href === "/" ? pathname === "/" : prefixes.some((p) => pathname === p || pathname.startsWith(p + "/"));
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active ? "text-primary" : "text-tertiary"
              }`}
            >
              {tab.icon}
              {tab.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
