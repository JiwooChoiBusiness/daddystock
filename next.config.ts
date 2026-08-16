import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 개발 중 같은 와이파이의 휴대폰/태블릿 접속 허용 (dev 전용, 배포에는 영향 없음)
  allowedDevOrigins: ["192.168.0.46", "192.168.0.*"],
};

export default nextConfig;
