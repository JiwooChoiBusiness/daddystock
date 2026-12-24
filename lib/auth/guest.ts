// 3분 체험(게스트) 공통 규칙 — 서버·브라우저 양쪽에서 씀 (비밀키·저장소를 쓰지 않는 것만 둘 것).
// 게스트는 계정이 아니다: users/에 저장하지 않고, 서명된 표(session.ts GUEST_COOKIE)만 가진 3분짜리 방문자.
// 게스트가 만든 자료(실험실·모의 계좌·리포트…)는 GUEST_KEEP_SEC 뒤 저절로 지워지고 목록에도 안 올라간다 (objectStore.ts)
// → 저녁 정산·가격 알림처럼 '모든 계정'을 도는 작업에 게스트가 끼지 않는다.
export const GUEST_NAME = "게스트";
export const GUEST_SEC = 180;
export const GUEST_KEEP_SEC = 1800;
/** 화면이 남은 시간을 아는 쿠키 (이 기기 시계 기준, 화면이 직접 심음). 잠금은 이 값이 아니라 서명된 표로만 한다 */
export const GUEST_UNTIL_COOKIE = "ds_guest_until";

export const isGuestId = (id: string) => /^g_[0-9a-f]{16}$/.test(id);
/** 게스트 자료의 저장 키인지 — 예: paper/g_….json, lab/g_…/s/….json, feed/prefs/g_….json */
export const isGuestKey = (key: string) => /\/g_[0-9a-f]{16}[/.]/.test(key);

/** 게스트에게 막는 요청이면 안내 문구, 아니면 null (proxy.ts). 관리자 화면·카카오 연결·관리자에게 남는 요청만 막고 나머지 메뉴는 연다 */
export function guestBlocked(method: string, pathname: string): string | null {
  const under = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  if (under("/admin") || under("/api/admin") || under("/api/auth/admin")) return "관리자만 볼 수 있어요";
  if (under("/api/kakao")) return "체험 중에는 카카오톡을 연결할 수 없어요";
  if (method === "POST" && under("/api/alerts")) return "체험 중에는 알림을 보내 드릴 수 없어서 저장하지 않아요";
  if (method === "POST" && under("/api/feed/requests")) return "체험 중에는 요청을 보낼 수 없어요";
  return null;
}
