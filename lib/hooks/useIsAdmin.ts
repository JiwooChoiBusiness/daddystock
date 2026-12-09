"use client";
// 지금 로그인한 계정이 관리자인지 (한 번만 물어보고 같이 씀) — 리포트 탭·비서의 [대시보드로 만들기] 같은 관리자 전용 표시에
import { useEffect, useState } from "react";

let cached: Promise<boolean> | null = null;
const ask = () =>
  (cached ??= fetch("/api/auth/me", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((b: { account?: { role?: string } | null } | null) => b?.account?.role === "admin")
    .catch(() => {
      cached = null;
      return false;
    }));

export function useIsAdmin(): boolean {
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    let alive = true;
    ask().then((v) => alive && setAdmin(v));
    return () => {
      alive = false;
    };
  }, []);
  return admin;
}
