"use client";
// 지금 로그인한 계정 (한 번만 물어보고 같이 씀) — 리포트 탭·비서의 [대시보드로 만들기]는 로그인한 누구나, 다른 계정에 보내기는 관리자만
import { useEffect, useState } from "react";

type Me = { loggedIn: boolean; admin: boolean; guest: boolean }; // guest: 3분 체험 중 (loggedIn도 true — 메뉴는 같이 열림)
let cached: Promise<Me> | null = null;
const ask = () =>
  (cached ??= fetch("/api/auth/me", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((b: { account?: { role?: string; guest?: boolean } | null } | null) => ({ loggedIn: !!b?.account, admin: b?.account?.role === "admin", guest: !!b?.account?.guest }))
    .catch(() => {
      cached = null;
      return { loggedIn: false, admin: false, guest: false };
    }));

export function useMe(): Me {
  const [me, setMe] = useState<Me>({ loggedIn: false, admin: false, guest: false });
  useEffect(() => {
    let alive = true;
    ask().then((v) => alive && setMe(v));
    return () => {
      alive = false;
    };
  }, []);
  return me;
}

export const useIsAdmin = () => useMe().admin;
