// 로그인 없이 열어 두는 경로 — 나머지 화면·API는 잠금(AUTH_ENFORCE=1일 때). /tour = 포트폴리오용 소개 페이지
// 예약 작업·관리 API는 자체 비밀키(Bearer CRON_SECRET)로 보호되므로 여기서는 통과시킨다.
const PUBLIC_EXACT = new Set(["/login", "/tour", "/manifest.json", "/sw.js", "/favicon.ico", "/icon-192.png", "/icon-512.png", "/robots.txt"]);
const PUBLIC_PREFIX = [
  "/_next/", // 빌드 파일
  "/fonts/",
  "/api/auth/", // 로그인·로그아웃 (각 라우트가 직접 확인)
  "/api/kakao/callback", // 카카오가 돌아오는 주소
  "/api/cron/", // Bearer CRON_SECRET
  "/api/kakao/notify", // Bearer CRON_SECRET
  "/api/kakao/admin", // Bearer CRON_SECRET
  "/api/assistant/logs", // Bearer CRON_SECRET (질문 기록 조회)
];

export function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT.has(pathname)) return true;
  if (PUBLIC_PREFIX.some((p) => pathname.startsWith(p))) return true;
  return /\.(png|jpg|jpeg|svg|ico|webp|woff2?|txt)$/.test(pathname);
}

export const authEnforced = () => process.env.AUTH_ENFORCE === "1";
