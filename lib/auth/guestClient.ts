// 3분 체험(게스트) — 브라우저 쪽. 남은 시간 표시와 이 기기 저장 공간 나누기에만 쓴다 (잠금은 서버의 서명된 표로만).
// 게스트는 관심종목·설정·대화 기록을 따로 저장한다: 가족이 쓰던 폰에서 체험을 눌러도 가족 자료가 보이거나 바뀌지 않게.
import { GUEST_UNTIL_COOKIE } from "./guest";

export const GUEST_STORAGE_PREFIX = "td.guest.";
export const GUEST_DB_NAME = "daddystock-guest";

/** 체험이 끝나는 때 (이 기기 시계, ms). 체험 중이 아니면 0 */
export function guestUntil(): number {
  if (typeof document === "undefined") return 0;
  const m = document.cookie.match(new RegExp(`(?:^|; )${GUEST_UNTIL_COOKIE}=(\\d+)`));
  return m ? Number(m[1]) : 0;
}
export const isGuestBrowser = () => guestUntil() > 0;

/** 체험 시작. 되면 null, 안 되면 안내 문구 */
export async function startGuest(): Promise<string | null> {
  const res = await fetch("/api/auth/guest", { method: "POST" }).catch(() => null);
  const b = (await res?.json().catch(() => null)) as { member?: boolean; fresh?: boolean; ms?: number; error?: { message?: string } } | null;
  if (!res?.ok || !b) return b?.error?.message ?? "체험을 시작하지 못했어요. 잠시 뒤 다시 눌러 주세요.";
  if (b.member) return null; // 이미 로그인한 기기
  if (b.fresh) {
    // 앞사람이 체험하며 남긴 것은 지우고 새로
    try {
      for (const k of Object.keys(window.localStorage)) if (k.startsWith(GUEST_STORAGE_PREFIX)) window.localStorage.removeItem(k);
      window.indexedDB?.deleteDatabase(GUEST_DB_NAME);
    } catch {
      // 저장소를 못 쓰는 브라우저 — 그대로 진행
    }
  }
  document.cookie = `${GUEST_UNTIL_COOKIE}=${Date.now() + (b.ms ?? 0)}; path=/; max-age=86400; samesite=lax`;
  return null;
}
