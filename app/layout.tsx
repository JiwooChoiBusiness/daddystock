import type { Metadata, Viewport } from "next";
import "./globals.css";
import BottomTabBar from "@/components/ui/BottomTabBar";

export const metadata: Metadata = {
  title: "추세 대시보드",
  description: "이동평균 크로스오버 기반 추세 전환 감지 대시보드",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false, // 차트 핀치 줌과 페이지 줌 충돌 방지
  themeColor: "#111214",
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="antialiased">
      <head>
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
      </head>
      <body className="mx-auto min-h-dvh max-w-3xl pb-24">
        {children}
        <BottomTabBar />
      </body>
    </html>
  );
}
