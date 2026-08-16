"use client";

import { useEffect, useId, useRef } from "react";

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}

export default function BottomSheet({ open, onClose, title, children }: BottomSheetProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // onClose가 렌더마다 바뀌어도 리스너 effect는 open에만 반응하도록
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    // 배경 스크롤 잠금 + 포커스 이동
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const prevFocus = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();

    // 모바일 하드웨어/제스처 뒤로가기 = 시트 닫기 (페이지 이탈 방지)
    window.history.pushState({ tdSheet: true }, "");
    const onPop = () => onCloseRef.current();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      // 백드롭/버튼으로 닫힌 경우 더미 히스토리 제거 (뒤로가기로 닫힌 경우는 이미 pop됨)
      if (window.history.state?.tdSheet) window.history.back();
      prevFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 animate-[sheet-fade_.2s_ease-out] bg-black/55" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 mx-auto max-h-[75dvh] max-w-3xl animate-[sheet-up_.25s_cubic-bezier(.2,.8,.3,1)] overflow-y-auto rounded-t-3xl bg-elevated pb-[max(env(safe-area-inset-bottom),16px)] outline-none"
      >
        <div className="sticky top-0 z-10 bg-elevated pb-1 pt-2.5">
          <div className="mx-auto h-1 w-9 rounded-full bg-subtle" />
          <div className="flex items-center justify-between px-5 pt-3">
            {title && (
              <h2 id={titleId} className="text-[17px] font-bold">
                {title}
              </h2>
            )}
            <button onClick={onClose} aria-label="닫기" className="-mr-2 p-2 text-tertiary">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
