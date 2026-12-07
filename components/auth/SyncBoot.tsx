"use client";
// 로그인한 계정과 관심종목·진입가·설정 맞추기 시작 (화면을 옮길 때마다 확인 — 로그인 직후에도 시작되게)
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { startSync } from "@/lib/storage/sync";

export default function SyncBoot() {
  const pathname = usePathname();
  useEffect(() => {
    if (pathname === "/login") return;
    void startSync();
  }, [pathname]);
  return null;
}
