import { NextRequest, NextResponse } from "next/server";
import { listKakaoUsers, saveKakaoUser } from "@/lib/kakao/store";

// 관리자 지정 (Bearer CRON_SECRET): body { nickname: string, admin: boolean }
// 관리자는 알림이 못 나간 날 안내 카톡을 받는다. 이름을 코드에 남기지 않으려고 저장소에 표시한다.
export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { nickname?: unknown; admin?: unknown };
  if (typeof body.nickname !== "string" || typeof body.admin !== "boolean") {
    return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });
  }
  const users = (await listKakaoUsers()).filter((u) => u.nickname === body.nickname);
  for (const u of users) await saveKakaoUser({ ...u, admin: body.admin });
  return NextResponse.json({ ok: true, updated: users.length });
}
