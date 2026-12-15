"use client";
// 설정 화면(관리자만): 관리자 화면으로 가는 링크 - 기록은 /admin 에서 사람·기간별로 (2026-12-12 정리)
import { useEffect, useState } from "react";
import Link from "next/link";

export default function AdminLogs() {
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { account?: { role?: string } | null } | null) => alive && setAdmin(b?.account?.role === "admin"))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!admin) return null;
  return (
    <section className="mt-6">
      <Link href="/admin" className="flex items-center justify-between rounded-2xl bg-surface p-4">
        <span>
          <span className="block text-[15px] font-semibold">관리자 화면</span>
          <span className="mt-0.5 block text-[12.5px] text-secondary">활동 기록 · ML 성적표 · ML 개발 · 알림 · 저장소</span>
        </span>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-tertiary" aria-hidden>
          <path d="m9 6 6 6-6 6" />
        </svg>
      </Link>
    </section>
  );
}
