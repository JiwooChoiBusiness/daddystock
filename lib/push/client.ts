"use client";

// 클라이언트 푸시 등록/해제/동기화 (설정 화면 + PushSync에서 사용)
import { storageGet, storageSet } from "@/lib/storage/store";
import { getSettings } from "@/lib/storage/settings";
import { getWatchlist } from "@/lib/storage/watchlist";
import { getLevelsMap } from "@/lib/storage/levels";
import { getSignalOverrides } from "@/lib/storage/signalOverrides";
import type { PushDeviceRecord } from "./types";

export interface PushState {
  enabled: boolean;
  deviceId: string;
}

export const PUSH_KEY = "push";
export const EMPTY_PUSH: PushState = { enabled: false, deviceId: "" };

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function buildRecord(): Promise<PushDeviceRecord | null> {
  const state = storageGet<PushState>(PUSH_KEY, EMPTY_PUSH);
  if (!state.enabled || !state.deviceId || !pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration("/sw.js");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return null;
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return null;

  const settings = getSettings();
  const levelsMap = getLevelsMap();
  const levels: PushDeviceRecord["levels"] = {};
  for (const [symbol, lv] of Object.entries(levelsMap)) {
    if (lv.target != null || lv.stop != null) {
      levels[symbol] = { target: lv.target, stop: lv.stop };
    }
  }
  return {
    id: state.deviceId,
    subscription: {
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    },
    watchlist: getWatchlist().map((w) => ({ symbol: w.symbol, name: w.name })),
    levels,
    maLines: settings.maLines,
    signal: settings.signal,
    signalOverrides: getSignalOverrides(),
    updatedAt: Date.now(),
  };
}

/** 현재 관심종목/레벨/설정 스냅샷을 서버에 반영 */
export async function syncPushRecord(): Promise<boolean> {
  const record = await buildRecord();
  if (!record) return false;
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(record),
  });
  return res.ok;
}

export async function enablePush(): Promise<{ ok: true } | { ok: false; reason: string }> {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!key) return { ok: false, reason: "서버에 알림 키가 아직 설정되지 않았어요" };
  if (!pushSupported()) {
    return {
      ok: false,
      reason: "이 브라우저는 알림을 지원하지 않아요. 아이폰은 사파리에서 홈 화면에 추가한 뒤 그 아이콘으로 열어 주세요",
    };
  }
  try {
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return { ok: false, reason: "알림 권한이 거부됐어요. 브라우저 설정에서 허용해 주세요" };
    }
    await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key) as BufferSource,
    });
    const prev = storageGet<PushState>(PUSH_KEY, EMPTY_PUSH);
    storageSet(PUSH_KEY, { enabled: true, deviceId: prev.deviceId || crypto.randomUUID() });
    const synced = await syncPushRecord();
    if (!synced) return { ok: false, reason: "서버 등록에 실패했어요. 잠시 후 다시 시도해 주세요" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "알림 등록에 실패했어요. 잠시 후 다시 시도해 주세요" };
  }
}

export async function disablePush(): Promise<void> {
  const state = storageGet<PushState>(PUSH_KEY, EMPTY_PUSH);
  storageSet(PUSH_KEY, { ...state, enabled: false });
  try {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const sub = await reg?.pushManager.getSubscription();
    await sub?.unsubscribe();
  } catch {
    // 구독 해제 실패해도 서버 레코드는 지운다
  }
  if (state.deviceId) {
    await fetch(`/api/push/subscribe?id=${encodeURIComponent(state.deviceId)}`, {
      method: "DELETE",
    }).catch(() => {});
  }
}

export async function sendTestPush(): Promise<boolean> {
  const state = storageGet<PushState>(PUSH_KEY, EMPTY_PUSH);
  if (!state.deviceId) return false;
  const res = await fetch(`/api/push/test?id=${encodeURIComponent(state.deviceId)}`, {
    method: "POST",
  });
  return res.ok;
}
