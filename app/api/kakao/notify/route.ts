import { NextRequest, NextResponse } from "next/server";
import { kakaoConfigured, sendToMe } from "@/lib/kakao/api";
import { listKakaoUsers, saveKakaoUser } from "@/lib/kakao/store";

// 관리용 카톡 알림 (Bearer CRON_SECRET) — 예: 작업 완료·점검 안내를 특정 사용자에게.
// body: { text: string (최대 200자), to?: 카카오 닉네임 (없으면 연결된 모두), url?: 사이트 내 경로 }
export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  if (!kakaoConfigured()) return NextResponse.json({ error: { code: "NOT_CONFIGURED" } }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { text?: unknown; to?: unknown; url?: unknown };
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 200) : "";
  if (!text) return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });
  const path = typeof body.url === "string" && body.url.startsWith("/") ? body.url : "/";

  const users = (await listKakaoUsers()).filter((u) => typeof body.to !== "string" || u.nickname === body.to);
  const results: { nickname: string; status: "sent" | "failed" }[] = [];
  for (const user of users) {
    try {
      const fresh = await sendToMe(user, { text, url: `${req.nextUrl.origin}${path}`, buttonTitle: "열어 보기" });
      await saveKakaoUser({ ...fresh, lastSentAt: Date.now() });
      results.push({ nickname: user.nickname, status: "sent" });
    } catch {
      results.push({ nickname: user.nickname, status: "failed" });
    }
  }
  return NextResponse.json({ ok: true, results });
}
