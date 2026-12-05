// 웹 푸시 알림은 2026-12에 없앴다 (카카오톡 저녁 알림으로 대체).
// 예전에 알림을 켠 기기에 남아 있는 서비스 워커가 이 파일로 갱신되면 스스로 등록을 해제한다.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(self.registration.unregister());
});
