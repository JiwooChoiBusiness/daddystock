import { NextRequest, NextResponse } from "next/server";
import { exchangeCode, getMe, sendToMe } from "@/lib/kakao/api";
import { deleteKakaoUser, listKakaoUsers, newConnectId, saveKakaoUser } from "@/lib/kakao/store";

export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const back = (query: string) => {
    const res = NextResponse.redirect(new URL(`/settings?${query}`, origin));
    res.cookies.delete({ name: "kakao_oauth_state", path: "/api/kakao" });
    return res;
  };

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (req.nextUrl.searchParams.get("error")) return back("kakao=denied");
  if (!code || !state || state !== req.cookies.get("kakao_oauth_state")?.value) {
    return back("kakao=error");
  }

  try {
    const token = await exchangeCode(code, origin);
    const granted = (token.scope ?? "").split(/[ ,]/);
    if (!granted.includes("talk_message")) return back("kakao=no-message-consent");
    if (!token.refresh_token) return back("kakao=error");

    const me = await getMe(token.access_token);
    const now = Date.now();

    // 같은 카카오 계정의 이전 연결은 정리 (기기를 바꿔 다시 연결한 경우)
    const existing = await listKakaoUsers();
    await Promise.all(
      existing.filter((u) => u.kakaoId === me.id).map((u) => deleteKakaoUser(u.connectId))
    );

    const user = {
      connectId: newConnectId(),
      kakaoId: me.id,
      nickname: me.nickname,
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      accessExpiresAt: now + token.expires_in * 1000,
      refreshExpiresAt: now + (token.refresh_token_expires_in ?? 0) * 1000,
      connectedAt: now,
    };
    await saveKakaoUser(user);

    // 연결 확인 메시지 (실패해도 연결은 유지)
    await sendToMe(user, {
      text: `${me.nickname}님, 추세 대시보드와 카카오톡이 연결됐어요.\n국장이 열리는 날 장 마감 후 저녁(16~19시)에 연속 상승·하락 종목을 이 채팅방으로 보내드릴게요. (설정 > 알림에서 조정)`,
      url: origin,
    }).catch(() => {});

    return back(`kakao=connected&cid=${encodeURIComponent(user.connectId)}`);
  } catch {
    return back("kakao=error");
  }
}
