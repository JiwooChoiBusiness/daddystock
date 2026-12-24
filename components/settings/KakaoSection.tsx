"use client";

import { useEffect, useState } from "react";
import { useMe } from "@/lib/hooks/useIsAdmin";
import { useStorageValue } from "@/lib/hooks/useStorage";
import { storageSet } from "@/lib/storage/store";
import { MAX_STREAK, MIN_STREAK, type MoversPrefs } from "@/lib/krx/movers";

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
  alerts?: { movers: MoversPrefs; levels?: { enabled: boolean } };
}

/** 받을 알림: 가격 알림 — 종목 화면에서 정한 가격에 닿으면 (장중 5분마다 확인) */
function LevelsAlertSetting({
  connectId,
  enabled,
  onChange,
  onToast,
}: {
  connectId: string;
  enabled: boolean;
  onChange: (on: boolean) => void;
  onToast: (msg: string) => void;
}) {
  async function toggle() {
    const next = !enabled;
    onChange(next); // 낙관적 반영
    const res = await fetch(`/api/kakao/me?cid=${encodeURIComponent(connectId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ levels: { enabled: next } }),
    }).catch(() => null);
    if (!res?.ok) {
      onChange(!next);
      onToast("저장하지 못했어요. 잠시 후 다시 시도해 주세요");
    }
  }
  return (
    <div className="mt-2 rounded-xl bg-base p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold">가격 알림</div>
          <p className="mt-0.5 text-[12px] text-tertiary">
            종목 화면 [가격 알림]에서 정한 가격에 닿으면 바로 · 장중 5분마다 확인 (몇 분 늦을 수 있어요)
          </p>
        </div>
        <button
          onClick={toggle}
          role="switch"
          aria-checked={enabled}
          aria-label="가격 알림"
          className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${enabled ? "bg-accent" : "bg-fill"}`}
        >
          <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${enabled ? "left-6" : "left-1"}`} />
        </button>
      </div>
    </div>
  );
}

/** 받을 알림: 전날 급등락 종목 — 변경 즉시 서버에 저장 */
function MoversAlertSettings({
  connectId,
  prefs,
  onChange,
  onToast,
}: {
  connectId: string;
  prefs: MoversPrefs;
  onChange: (p: MoversPrefs) => void;
  onToast: (msg: string) => void;
}) {
  async function save(next: MoversPrefs) {
    if (!next.markets.KOSPI && !next.markets.KOSDAQ) {
      onToast("코스피·코스닥 중 하나는 선택해야 해요");
      return;
    }
    const prev = prefs;
    onChange(next); // 낙관적 반영
    const res = await fetch(`/api/kakao/me?cid=${encodeURIComponent(connectId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ movers: next }),
    }).catch(() => null);
    if (!res?.ok) {
      onChange(prev);
      onToast("저장하지 못했어요. 잠시 후 다시 시도해 주세요");
    }
  }

  const stepStreak = (delta: number) =>
    save({ ...prefs, streakDays: Math.min(MAX_STREAK, Math.max(MIN_STREAK, prefs.streakDays + delta)) });

  return (
    <div className="mt-3 border-t border-subtle pt-3">
      <div className="text-[13px] font-medium text-secondary">받을 알림</div>
      <div className="mt-2 rounded-xl bg-base p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold">연속 상승·하락 종목 (장 마감 알림)</div>
            <p className="mt-0.5 text-[12px] text-tertiary">
              국장 개별주 · 정규장 종가 기준 · 개장일 장 마감 후 저녁 (6~8시)
            </p>
          </div>
          <button
            onClick={() => save({ ...prefs, enabled: !prefs.enabled })}
            role="switch"
            aria-checked={prefs.enabled}
            aria-label="연속 상승·하락 종목 알림"
            className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${prefs.enabled ? "bg-accent" : "bg-fill"}`}
          >
            <span
              className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${prefs.enabled ? "left-6" : "left-1"}`}
            />
          </button>
        </div>

        {prefs.enabled && (
          <>
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[13px] text-secondary">며칠 연속으로</span>
              <div className="flex items-center gap-2">
                <button onClick={() => stepStreak(-1)} className="h-9 w-9 rounded-xl bg-surface text-[16px]" aria-label="연속 일수 줄이기">
                  −
                </button>
                <span className="tabular w-14 text-center text-[15px] font-bold">{prefs.streakDays}일</span>
                <button onClick={() => stepStreak(1)} className="h-9 w-9 rounded-xl bg-surface text-[16px]" aria-label="연속 일수 늘리기">
                  +
                </button>
              </div>
            </div>
            <div className="mt-3 flex gap-1.5">
              {(["KOSPI", "KOSDAQ"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => save({ ...prefs, markets: { ...prefs.markets, [m]: !prefs.markets[m] } })}
                  className={`h-9 flex-1 rounded-xl text-[13px] font-semibold ${
                    prefs.markets[m] ? "bg-accent-bg text-accent" : "bg-surface text-tertiary"
                  }`}
                >
                  {m === "KOSPI" ? "코스피" : "코스닥"}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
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
  const { guest } = useMe();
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
          <div className="text-[15px]">카카오톡 알림</div>
          <p className="mt-0.5 text-[12px] text-tertiary">
            {connected
              ? `${status?.nickname}님 계정으로 연결됨`
              : "고른 알림을 카카오톡 나와의 채팅으로 보내드려요 · 연속 종목은 장 마감 후 저녁에, 가격 알림은 정한 가격에 닿으면 장중에"}
          </p>
        </div>
        {connected ? (
          <span className="shrink-0 rounded-full bg-[#FEE500] px-3 py-1.5 text-[12px] font-bold text-[#191919]">
            연결됨
          </span>
        ) : guest ? (
          <span className="shrink-0 text-[12px] text-tertiary">체험 중에는 안 돼요</span>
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

      {connected && status?.alerts && (
        <MoversAlertSettings
          connectId={local.connectId}
          prefs={status.alerts.movers}
          onChange={(movers) => setStatus((s) => (s?.alerts ? { ...s, alerts: { ...s.alerts, movers } } : s))}
          onToast={onToast}
        />
      )}
      {connected && status?.alerts && (
        <LevelsAlertSetting
          connectId={local.connectId}
          enabled={status.alerts.levels?.enabled !== false}
          onChange={(on) => setStatus((s) => (s?.alerts ? { ...s, alerts: { ...s.alerts, levels: { enabled: on } } } : s))}
          onToast={onToast}
        />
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
