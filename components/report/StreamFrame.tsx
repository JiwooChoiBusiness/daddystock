"use client";
// AI 가 화면을 쓰는 동안의 미리보기 — 스크립트 없이 스타일·본문만 (격리된 iframe 안에서 걸러 그림). 0.3초마다 갱신
import { useEffect, useRef, useState } from "react";
import { loadFonts, readTheme, SANDBOX, streamShell } from "@/lib/report/frame";

export default function StreamFrame({ html, className = "" }: { html: string; className?: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [shell] = useState(() => streamShell(readTheme()));
  const ready = useRef(false);
  const latest = useRef(html);
  const sent = useRef("");

  useEffect(() => {
    latest.current = html;
  }, [html]);

  useEffect(() => {
    const t = setInterval(() => {
      const w = ref.current?.contentWindow;
      if (!ready.current || !w || latest.current === sent.current) return;
      sent.current = latest.current;
      w.postMessage({ type: "ds-stream", html: latest.current }, "*");
    }, 300);
    return () => clearInterval(t);
  }, []);

  return (
    <iframe
      ref={ref}
      title="쓰는 중인 대시보드"
      sandbox={SANDBOX}
      referrerPolicy="no-referrer"
      srcDoc={shell}
      className={`block border-0 bg-base ${className}`}
      onLoad={() => {
        ready.current = true;
        const w = ref.current?.contentWindow;
        loadFonts().then((fonts) => fonts.length && w?.postMessage({ type: "ds-fonts", fonts }, "*"));
      }}
    />
  );
}
