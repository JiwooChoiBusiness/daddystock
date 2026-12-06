// 카카오 OAuth + "나에게 보내기" 메시지 API (서버 전용)
import { saveKakaoUser, type KakaoUser } from "./store";

const KAUTH = "https://kauth.kakao.com";
const KAPI = "https://kapi.kakao.com";

export const KAKAO_SCOPES = ["talk_message", "profile_nickname"];

export function kakaoConfigured(): boolean {
  return !!(process.env.KAKAO_REST_API_KEY && process.env.KAKAO_CLIENT_SECRET);
}

export function redirectUriFor(origin: string): string {
  return `${origin}/api/kakao/callback`;
}

/** scopes: 생략하면 알림 연결용(talk_message 포함), 카카오 로그인은 ["profile_nickname"]만 */
export function authorizeUrl(origin: string, state: string, scopes: string[] = KAKAO_SCOPES): string {
  const params = new URLSearchParams({
    client_id: process.env.KAKAO_REST_API_KEY!,
    redirect_uri: redirectUriFor(origin),
    response_type: "code",
    scope: scopes.join(","),
    state,
  });
  return `${KAUTH}/oauth/authorize?${params}`;
}

interface TokenResponse {
  access_token: string;
  expires_in: number; // 초
  refresh_token?: string;
  refresh_token_expires_in?: number; // 초
  scope?: string;
}

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${KAUTH}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
    body: new URLSearchParams({
      client_id: process.env.KAKAO_REST_API_KEY!,
      client_secret: process.env.KAKAO_CLIENT_SECRET!,
      ...params,
    }),
    cache: "no-store",
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`kakao token error: ${body.error_code ?? body.error} ${body.error_description ?? ""}`);
  return body as TokenResponse;
}

export function exchangeCode(code: string, origin: string): Promise<TokenResponse> {
  return tokenRequest({ grant_type: "authorization_code", redirect_uri: redirectUriFor(origin), code });
}

export async function getMe(accessToken: string): Promise<{ id: string; nickname: string }> {
  const res = await fetch(`${KAPI}/v2/user/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`kakao me error: ${body.code} ${body.msg ?? ""}`);
  return {
    id: String(body.id),
    nickname: body.kakao_account?.profile?.nickname ?? body.properties?.nickname ?? "카카오 사용자",
  };
}

/** 액세스 토큰이 곧 만료되면 갱신 (리프레시 토큰이 재발급되면 함께 교체) 후 저장 */
export async function ensureFreshToken(user: KakaoUser): Promise<KakaoUser> {
  const now = Date.now();
  if (user.accessExpiresAt - now > 10 * 60 * 1000) return user;
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: user.refreshToken });
  const next: KakaoUser = {
    ...user,
    accessToken: t.access_token,
    accessExpiresAt: now + t.expires_in * 1000,
    ...(t.refresh_token
      ? {
          refreshToken: t.refresh_token,
          refreshExpiresAt: now + (t.refresh_token_expires_in ?? 0) * 1000,
        }
      : {}),
  };
  await saveKakaoUser(next);
  return next;
}

export interface KakaoTextMessage {
  text: string; // 최대 200자
  url: string; // 등록된 웹 도메인 하위 URL
  buttonTitle?: string;
}

/** "나와의 채팅"으로 텍스트 메시지 발송. 토큰 갱신 포함 — 갱신된 사용자 레코드 반환 */
export async function sendToMe(user: KakaoUser, msg: KakaoTextMessage): Promise<KakaoUser> {
  const fresh = await ensureFreshToken(user);
  const template = {
    object_type: "text",
    text: msg.text.slice(0, 200),
    link: { web_url: msg.url, mobile_web_url: msg.url },
    button_title: msg.buttonTitle ?? "대시보드 열기",
  };
  const res = await fetch(`${KAPI}/v2/api/talk/memo/default/send`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${fresh.accessToken}`,
      "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
    },
    body: new URLSearchParams({ template_object: JSON.stringify(template) }),
    cache: "no-store",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.result_code !== 0) {
    throw new Error(`kakao send error: ${body.code ?? res.status} ${body.msg ?? ""}`);
  }
  return fresh;
}

/** 앱 연결 끊기 (사용자가 연결 해제할 때) — 실패해도 로컬 레코드는 삭제 */
export async function unlink(user: KakaoUser): Promise<void> {
  try {
    const fresh = await ensureFreshToken(user);
    await fetch(`${KAPI}/v1/user/unlink`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fresh.accessToken}` },
      cache: "no-store",
    });
  } catch {
    // 무시
  }
}
