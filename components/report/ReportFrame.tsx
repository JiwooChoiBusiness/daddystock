"use client";
// 대시보드 미리보기 — 격리된 iframe(srcdoc, sandbox="allow-scripts"). HTML 이 바뀌면 새로 만들고, 데이터만 바뀌면 ds-data 로 다시 그리게 함.
import { useEffect, useRef, useState } from "react";
import { buildDoc, loadChartJs, loadFonts, readTheme, SANDBOX, type FrameData } from "@/lib/report/frame";

export default function ReportFrame({
  html,
  data,
  onError,
  className = "",
  autoHeight = false,
  minHeight = 200,
  onReady,
}: {
  html: string;
  data: FrameData;
  onError?: (message: string) => void;
  className?: string;
  /** 내용 높이에 맞춤 (홈 탭·썸네일) — 아니면 칸을 채우고 안에서 스크롤 */
  autoHeight?: boolean;
  minHeight?: number;
  /** 처음 다 그렸을 때 (썸네일 동시 로딩 제한용) */
  onReady?: () => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<{ html: string; doc: string; gen: number } | null>(null);
  const gen = useRef(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const loads = useRef(0);
  const rendered = useRef(false);
  const dataRef = useRef(data);
  const onErrorRef = useRef(onError);
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onErrorRef.current = onError;
    onReadyRef.current = onReady;
  }, [onError, onReady]);

  // HTML 이 바뀌면 문서를 새로 만든다 (그때의 데이터로)
  useEffect(() => {
    let alive = true;
    loadChartJs()
      .catch(() => "")
      .then((cj) => {
        if (!alive) return;
        loads.current = 0;
        rendered.current = false;
        setFailed(null);
        setSrc({ html, doc: buildDoc(html, dataRef.current, readTheme(), cj), gen: ++gen.current });
      });
    return () => {
      alive = false;
    };
  }, [html]);

  // 데이터만 바뀌면 (새로고침) 다시 그리게
  useEffect(() => {
    if (dataRef.current === data) return;
    dataRef.current = data;
    const w = ref.current?.contentWindow;
    if (w && rendered.current) w.postMessage({ type: "ds-data", data }, "*");
    else if (src)
      loadChartJs()
        .catch(() => "")
        .then((cj) => {
          loads.current = 0;
          rendered.current = false;
          setSrc({ html, doc: buildDoc(html, data, readTheme(), cj), gen: ++gen.current });
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // iframe 이 보낸 것만 받는다
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!ref.current || e.source !== ref.current.contentWindow) return;
      const m = (e.data ?? {}) as { type?: string; message?: string; render?: boolean };
      if (m.type === "ds-ready") {
        rendered.current = !!m.render;
        onReadyRef.current?.();
      }
      else if (m.type === "ds-size" && typeof (m as { h?: unknown }).h === "number") setHeight(Math.min(20000, (m as { h: number }).h));
      else if (m.type === "ds-error" && m.message) onErrorRef.current?.(m.message);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  if (failed) return <div className={`flex items-center justify-center p-6 text-[13px] text-secondary ${className}`}>{failed}</div>;
  if (!src) return <div className={`animate-pulse bg-surface ${className}`} />;
  return (
    <iframe
      key={src.gen}
      ref={ref}
      title="대시보드 미리보기"
      sandbox={SANDBOX}
      referrerPolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; usb 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'"
      srcDoc={src.doc}
      className={`block border-0 bg-base ${className}`}
      style={autoHeight ? { height: Math.max(minHeight, height ?? minHeight) } : undefined}
      onLoad={() => {
        loads.current += 1;
        if (loads.current > 1) return setFailed("결과물이 다른 페이지로 이동하려 해서 닫았어요.");
        // 기본 글꼴 Pretendard 넘기기 (iframe 은 외부 글꼴을 못 받음)
        const w = ref.current?.contentWindow;
        loadFonts().then((fonts) => fonts.length && w?.postMessage({ type: "ds-fonts", fonts }, "*"));
      }}
    />
  );
}
