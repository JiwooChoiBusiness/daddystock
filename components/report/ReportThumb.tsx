"use client";
// 목록 카드 썸네일 = 실제 화면을 폭 720px 로 그려 카드 폭에 맞게 줄임 (이미지 아님). 보일 때만, 한 번에 2개까지
import { useEffect, useRef, useState } from "react";
import ReportFrame from "./ReportFrame";
import { frameData } from "@/lib/report/frame";
import type { ReportView } from "@/lib/report/types";

const VIRTUAL_W = 720;
const H = 176;
let active = 0;
const queue: (() => void)[] = [];
function acquire(): Promise<() => void> {
  return new Promise((res) => {
    const go = () => {
      active++;
      let done = false;
      res(() => {
        if (done) return;
        done = true;
        active--;
        queue.shift()?.();
      });
    };
    if (active < 2) go();
    else queue.push(go);
  });
}

/** published: 홈에 게시한 버전으로 (홈 카드) */
export default function ReportThumb({ id, updated, published = false, height = H }: { id: string; updated: number; published?: boolean; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [view, setView] = useState<ReportView | null | "none">(null);
  const [scale, setScale] = useState(0.45);
  const release = useRef<(() => void) | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: "300px" });
    io.observe(el);
    const ro = new ResizeObserver(() => setScale(el.clientWidth / VIRTUAL_W));
    ro.observe(el);
    return () => {
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    acquire().then((rel) => {
      release.current = rel;
      timer = setTimeout(rel, 12_000); // 늦어도 다음 것에 자리 양보
      if (!alive) return rel();
      fetch(`/api/report/${id}/view?thumb=1${published ? "&ver=published" : ""}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((v: ReportView) => alive && setView(v.html ? v : "none"))
        .catch(() => {
          if (alive) setView("none");
          rel();
        });
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      release.current?.();
    };
  }, [visible, id, updated, published]);

  return (
    <div ref={box} className="relative overflow-hidden rounded-xl bg-base" style={{ height }} aria-hidden>
      {view && view !== "none" ? (
        <div className="pointer-events-none absolute left-0 top-0 origin-top-left" style={{ width: VIRTUAL_W, transform: `scale(${scale})` }}>
          {/* 내용 높이만큼 그리고 카드에서 잘라 보임 (썸네일 안에 스크롤바가 생기지 않게) */}
          <ReportFrame html={view.html} data={frameData(view.title, view.sources)} className="w-full" autoHeight minHeight={Math.ceil(height / scale)} onReady={() => release.current?.()} />
        </div>
      ) : view === "none" ? (
        <div className="flex h-full items-center justify-center text-[12px] text-tertiary">아직 화면이 없어요</div>
      ) : (
        <div className="h-full animate-pulse bg-surface" />
      )}
    </div>
  );
}
