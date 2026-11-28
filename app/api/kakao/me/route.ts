import { NextRequest, NextResponse } from "next/server";
import { sendToMe, unlink } from "@/lib/kakao/api";
import { deleteKakaoUser, getKakaoUser, saveKakaoUser } from "@/lib/kakao/store";

// 이 기기에 연결된 카카오 계정 — connectId(랜덤)를 아는 기기만 조회/테스트/해제 가능

export async function GET(req: NextRequest) {
  const user = await getKakaoUser(req.nextUrl.searchParams.get("cid") ?? "");
  if (!user) return NextResponse.json({ connected: false });
  return NextResponse.json({
    connected: true,
    nickname: user.nickname,
    connectedAt: user.connectedAt,
    refreshExpiresAt: user.refreshExpiresAt,
    lastSentAt: user.lastSentAt ?? null,
  });
}

/** 테스트 메시지 발송 */
export async function POST(req: NextRequest) {
  const user = await getKakaoUser(req.nextUrl.searchParams.get("cid") ?? "");
  if (!user) return NextResponse.json({ error: { code: "NOT_CONNECTED" } }, { status: 404 });
  try {
    const fresh = await sendToMe(user, {
      text: "테스트 메시지예요. 이 메시지가 보이면 아침 알림도 잘 받으실 수 있어요.",
      url: req.nextUrl.origin,
    });
    await saveKakaoUser({ ...fresh, lastSentAt: Date.now() });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: { code: "SEND_FAILED" } }, { status: 502 });
  }
}

/** 연결 해제 */
export async function DELETE(req: NextRequest) {
  const user = await getKakaoUser(req.nextUrl.searchParams.get("cid") ?? "");
  if (user) {
    await unlink(user);
    await deleteKakaoUser(user.connectId);
  }
  return NextResponse.json({ ok: true });
}
