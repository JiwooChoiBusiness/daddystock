import { NextRequest, NextResponse } from "next/server";
import { krxTradingDay } from "@/lib/market/krxCalendar";
import { kakaoConfigured, sendToMe } from "@/lib/kakao/api";
import { listKakaoUsers, saveKakaoUser } from "@/lib/kakao/store";

// 국장 개장일 아침 7시 카카오톡 알림 (GitHub Actions가 호출).
// ?dry=1  : 발송 없이 판정 결과만 반환
// ?force=1: 휴장일이어도 발송 (테스트용)
export const maxDuration = 60;

function buildMessage(date: string): string {
  // TODO: 보낼 내용 확정 후 교체 — 지금은 개장일 안내만
  const [, m, d] = date.split("-").map(Number);
  return `${m}월 ${d}일, 오늘은 국장이 열리는 날이에요.\n오전 9시 개장 전에 관심종목을 확인해 보세요.`;
}

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  if (!kakaoConfigured()) {
    return NextResponse.json({ error: { code: "KAKAO_NOT_CONFIGURED" } }, { status: 503 });
  }

  const day = krxTradingDay();
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const force = req.nextUrl.searchParams.get("force") === "1";
  if (!day.open && !force) {
    return NextResponse.json({ ok: true, skipped: day.reason, date: day.date });
  }

  const users = await listKakaoUsers();
  if (dry) {
    return NextResponse.json({ ok: true, dry: true, date: day.date, recipients: users.length, calendarStale: !!day.calendarStale });
  }

  const text = buildMessage(day.date);
  const url = req.nextUrl.origin;
  let sent = 0;
  const failed: string[] = [];
  for (const user of users) {
    try {
      const fresh = await sendToMe(user, { text, url });
      await saveKakaoUser({ ...fresh, lastSentAt: Date.now() });
      sent++;
    } catch {
      failed.push(user.nickname); // 토큰 만료 등 — 재연결 필요
    }
  }

  return NextResponse.json({
    ok: true,
    date: day.date,
    recipients: users.length,
    sent,
    failed,
    calendarStale: !!day.calendarStale,
  });
}
