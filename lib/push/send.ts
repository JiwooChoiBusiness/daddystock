// web-push 발송 래퍼 (서버 전용)
import webpush from "web-push";
import type { PushDeviceRecord, PushPayload } from "./types";
import { deleteDevice } from "./store";

let configured = false;

export function pushConfigured(): boolean {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

function ensureConfigured() {
  if (configured) return;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:admin@example.com",
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!
  );
  configured = true;
}

/** @returns 발송 성공 여부. 구독이 만료(404/410)면 기기 레코드를 삭제한다 */
export async function sendPush(device: PushDeviceRecord, payload: PushPayload): Promise<boolean> {
  ensureConfigured();
  try {
    await webpush.sendNotification(device.subscription, JSON.stringify(payload), { TTL: 3600 });
    return true;
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) {
      await deleteDevice(device.id).catch(() => {});
    }
    return false;
  }
}
