"use client";

import { useEffect, useState } from "react";
import { useStorageValue } from "@/lib/hooks/useStorage";
import { storageSet } from "@/lib/storage/store";

interface KakaoLocal {
  connectId: string;
}
const KAKAO_KEY = "kakao";
const EMPTY_KAKAO: KakaoLocal = { connectId: "" };

interface KakaoStatus {
  connected: boolean;
  nickname?: string;
  refreshExpiresAt?: number;
  /** 갱신 토큰 만료 7일 이내 (조회 시점에 계산) */
  expiringSoon?: boolean;
}

const CALLBACK_MESSAGES: Record<string, string> = {
  connected: "카카오톡이 연결됐어요. 나와의 채팅을 확인해 보세요",
  denied: "카카오 연결을 취소했어요",
  "no-message-consent": "'카카오톡 메시지 전송'에 동의해야 알림을 받을 수 있어요",
  "not-configured": "서버에 카카오 설정이 아직 없어요",
  error: "카카오 연결에 실패했어요. 잠시 후 다시 시도해 주세요",
};

export default function KakaoSection({ onToast }: { onToast: (msg: string) => void }) {
  const local = useStorageValue<KakaoLocal>(KAKAO_KEY, EMPTY_KAKAO);
  const [status, setStatus] = useState<KakaoStatus | null>(null);
  const [busy, setBusy] = useState(false);

  // 카카오 동의 후 콜백이 붙여 준 결과 처리 (?kakao=connected&cid=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("kakao");
    if (!result) return;
    const cid = params.get("cid");
    if (result === "connected" && cid) storageSet(KAKAO_KEY, { connectId: cid });
    onToast(CALLBACK_MESSAGES[result] ?? CALLBACK_MESSAGES.error);
    window.history.replaceState(null, "", "/settings");
  }, [onToast]);

  useEffect(() => {
    if (!local.connectId) return;
    let cancelled = false;
    fetch(`/api/kakao/me?cid=${encodeURIComponent(local.connectId)}`)
      .then((r) => r.json())
      .then((s: KakaoStatus) => {
        if (cancelled) return;
        const expiringSoon =
          s.connected && s.refreshExpiresAt != null && s.refreshExpiresAt - Date.now() < 7 * 86400 * 1000;
        setStatus({ ...s, expiringSoon });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [local.connectId]);

  const connected = !!local.connectId && status?.connected;
  const needsReconnect = !!local.connectId && !!status?.expiringSoon;

  async function sendTest() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/kakao/me?cid=${encodeURIComponent(local.connectId)}`, { method: "POST" });
      onToast(res.ok ? "테스트 메시지를 보냈어요 — 나와의 채팅을 확인해 보세요" : "발송에 실패했어요. 다시 연결해 주세요");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (busy || !window.confirm("카카오톡 알림 연결을 해제할까요?")) return;
    setBusy(true);
    try {
      await fetch(`/api/kakao/me?cid=${encodeURIComponent(local.connectId)}`, { method: "DELETE" });
      storageSet(KAKAO_KEY, EMPTY_KAKAO);
      setStatus(null);
      onToast("카카오톡 연결을 해제했어요");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 rounded-2xl bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[15px]">카카오톡 아침 알림</div>
          <p className="mt-0.5 text-[12px] text-tertiary">
            {connected
              ? `${status?.nickname}님 계정으로 연결됨 · 국장 여는 날 오전 7시`
              : "국장이 열리는 날 오전 7시에 카카오톡 나와의 채팅으로 보내드려요"}
          </p>
        </div>
        {connected ? (
          <span className="shrink-0 rounded-full bg-[#FEE500] px-3 py-1.5 text-[12px] font-bold text-[#191919]">
            연결됨
          </span>
        ) : (
          <a
            href="/api/kakao/login"
            className="flex h-9 shrink-0 items-center rounded-full bg-[#FEE500] px-4 text-[13px] font-bold text-[#191919]"
          >
            카카오로 연결
          </a>
        )}
      </div>

      {local.connectId && status && !status.connected && (
        <p className="mt-3 border-t border-subtle pt-3 text-[12px] text-down">
          연결이 끊어졌어요. 다시 연결해 주세요.
        </p>
      )}
      {needsReconnect && (
        <p className="mt-3 border-t border-subtle pt-3 text-[12px] text-down">
          연결이 곧 만료돼요. &lsquo;연결 해제&rsquo; 후 다시 연결해 주세요.
        </p>
      )}

      {connected && (
        <div className="mt-3 flex gap-2">
          <button
            onClick={sendTest}
            disabled={busy}
            className="h-10 flex-1 rounded-xl bg-base text-[13px] font-semibold text-secondary disabled:opacity-50"
          >
            테스트 메시지
          </button>
          <button
            onClick={disconnect}
            disabled={busy}
            className="h-10 flex-1 rounded-xl bg-base text-[13px] font-semibold text-tertiary disabled:opacity-50"
          >
            연결 해제
          </button>
        </div>
      )}
    </div>
  );
}
