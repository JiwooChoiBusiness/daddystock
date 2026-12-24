// 서버가 자기 자신을 다시 부르거나(점검 → 저녁 수집·ML) 카톡 버튼에 넣을 주소 (서버 전용).
// Vercel 예약 작업은 대표 주소가 아니라 배포마다 생기는 임시 주소(daddystock-xxxx.vercel.app)로 불린다. 임시 주소는
// Vercel 로그인으로 잠겨 있어 그대로 다시 부르면 우리 서버까지 오지 못한다 → 대표 주소로 바꾼다.
// (2026-12-25 발견: 그래서 12/9부터 밤 수급 다시 받기가 한 번도 안 됐음)
const SITE_HOST = "daddystock.vercel.app";

export function siteOrigin(req: { nextUrl: { origin: string; hostname: string } }): string {
  const { origin, hostname } = req.nextUrl;
  if (!hostname.endsWith(".vercel.app") || process.env.VERCEL_ENV === "preview") return origin; // 내 컴퓨터·미리보기 배포는 그대로
  return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || SITE_HOST}`;
}
