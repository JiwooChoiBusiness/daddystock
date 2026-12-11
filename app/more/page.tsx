"use client";
// 전체 — 하단 맨 오른쪽. 실험실·모의 계좌·설정
import Link from "next/link";

const ITEMS = [
  {
    href: "/lab",
    title: "실험실",
    desc: "말로 전략을 만들고, 그대로 샀다면 어땠을지 차트로 확인해요",
    icon: "M9 3h6M10 3v6L4.5 18.5A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.5L14 9V3M7 14h10",
  },
  {
    href: "/paper",
    title: "모의 계좌",
    desc: "가상 1억으로 사고팔아 보고, 코스피와 비교해요",
    icon: "M3 7h18v12H3zM3 7l2-3h14l2 3M7 12h4M16 12h1",
  },
  {
    href: "/settings",
    title: "설정",
    desc: "계정·카카오 알림·화면·차트 설정",
    icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z",
  },
];

export default function MorePage() {
  return (
    <main className="px-5 pt-6">
      <h1 className="text-2xl font-bold">전체</h1>
      <ul className="mt-5 space-y-2.5">
        {ITEMS.map((x) => (
          <li key={x.href}>
            <Link href={x.href} className="flex items-center gap-3.5 rounded-2xl bg-surface p-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-bg text-accent">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={x.icon} />
                </svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-bold">{x.title}</span>
                <span className="mt-0.5 block text-[13px] text-secondary">{x.desc}</span>
              </span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-tertiary" aria-hidden>
                <path d="m9 6 6 6-6 6" />
              </svg>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
