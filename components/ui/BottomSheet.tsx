"use client";

import { useEffect } from "react";

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}

export default function BottomSheet({ open, onClose, title, children }: BottomSheetProps) {
  // 시트가 열려 있는 동안 배경 스크롤 잠금
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/55" onClick={onClose} aria-hidden />
      <div className="absolute inset-x-0 bottom-0 mx-auto max-h-[75dvh] max-w-3xl overflow-y-auto rounded-t-3xl bg-elevated pb-[max(env(safe-area-inset-bottom),16px)]">
        <div className="sticky top-0 bg-elevated pb-1 pt-2.5">
          <div className="mx-auto h-1 w-9 rounded-full bg-subtle" />
          {title && <h2 className="px-5 pt-3 text-[17px] font-bold">{title}</h2>}
        </div>
        {children}
      </div>
    </div>
  );
}
