"use client";
// 3분 체험 중일 때 하단 탭 위 한 줄: 남은 시간 + 끝내기. 30초 남으면 위쪽에 한 번 알리고, 끝나면 로그인 화면으로.
import { useEffect, useState, useSyncExternalStore } from "react";
import { guestUntil } from "@/lib/auth/guestClient";

const noSubscribe = () => () => {};
const END_URL = "/login?error=guest-end";

export default function GuestBar() {
  const until = useSyncExternalStore(noSubscribe, guestUntil, () => 0);
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!until) return;
    const root = document.documentElement.style;
    root.setProperty("--guest-h", "36px"); // 떠 있는 버튼·안내가 이 줄만큼 올라가게 (Assistant·layout)
    const tick = () => {
      const t = Date.now();
      setNow(t);
      // 종목 팝업(iframe) 안에서는 바깥 화면이 넘긴다
      if (t >= until && window.top === window) window.location.replace(END_URL);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => {
      clearInterval(id);
      root.removeProperty("--guest-h");
    };
  }, [until]);

  if (!until || !now) return null;
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  const soon = left <= 30;
  return (
    <>
      <div className="border-b border-subtle">
        <div className="mx-auto flex h-9 max-w-3xl items-center justify-between px-5 text-[13px]">
          <span className={soon ? "font-semibold text-up" : "text-secondary"}>
            게스트 체험 중 · <span className="tabular">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span> 남음
          </span>
          <a href="/login" className="py-1.5 font-semibold text-accent">
            로그인
          </a>
        </div>
      </div>
      {left <= 30 && left > 25 && (
        <div role="status" className="pointer-events-none fixed inset-x-0 top-[calc(0.75rem+env(safe-area-inset-top))] z-[95] flex justify-center px-5">
          <span className="rounded-full bg-elevated px-4 py-2 text-[13px] font-semibold shadow-lg">체험이 30초 남았어요</span>
        </div>
      )}
    </>
  );
}
