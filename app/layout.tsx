import type { Metadata, Viewport } from "next";
import "./globals.css";
import Assistant from "@/components/assistant/Assistant";
import SyncBoot from "@/components/auth/SyncBoot";
import BottomTabBar from "@/components/ui/BottomTabBar";
import ThemeApplier from "@/components/ui/ThemeApplier";

export const metadata: Metadata = {
  title: "추세 대시보드",
  description: "이동평균 크로스오버 기반 추세 전환 감지 대시보드",
  manifest: "/manifest.json",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "추세 대시보드" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false, // 차트 핀치 줌과 페이지 줌 충돌 방지
  themeColor: "#111214",
  viewportFit: "cover",
};

// 첫 페인트 전에 저장된 테마 적용 (라이트 사용자 FOUC 방지)
// ?embed=1: 데이터 비서 팝업 안에 띄운 화면 — 하단 탭·뒤로 버튼 등을 숨김 (data-embed-hide)
const themeInit = `try{var s=JSON.parse(localStorage.getItem("td.v1.settings")||"{}");if(s.theme==="light")document.documentElement.dataset.theme="light"}catch(e){}try{if(/[?&]embed=1/.test(location.search))document.documentElement.dataset.embed="1"}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: data-theme을 첫 페인트 전 인라인 스크립트가 넣으므로
    // 서버 HTML과 달라지는 것이 의도된 동작
    <html lang="ko" className="antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
        <link rel="apple-touch-icon" href="/icon-192.png" />
      </head>
      <body className="mx-auto min-h-dvh max-w-3xl pb-[calc(6rem+var(--guest-h,0px))] pt-[env(safe-area-inset-top)]">
        <ThemeApplier />
        {/* 관심종목·진입가·설정을 로그인 계정과 맞춤 */}
        <SyncBoot />
        {children}
        <BottomTabBar />
        {/* 데이터 비서: 모든 화면 공통 (화면을 옮겨도 대화창 상태 유지). 로그인 화면·종목 팝업 안에서는 숨김 */}
        <Assistant />
      </body>
    </html>
  );
}
