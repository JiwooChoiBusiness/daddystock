// 로그인 상태(세션) 토큰 — 서명된 쿠키. 비밀번호·개인정보는 담지 않는다 (사용자 번호·세션 버전·만료만).
// httpOnly 쿠키라 페이지 자바스크립트(F12 콘솔 포함)에서 읽을 수 없고, 서명 때문에 위조·변조가 불가능하다.
// 서명 키: AUTH_SECRET(있으면) 또는 CRON_SECRET에서 파생. 키가 바뀌면 모두 로그아웃된다.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { GUEST_SEC, isGuestId } from "./guest";

export const SESSION_COOKIE = "ds_session";
export const SESSION_DAYS = 90; // 쓸 때마다 연장
const RENEW_WHEN_LEFT_DAYS = 60;

export interface SessionPayload {
  u: string; // 사용자 내부 ID
  v: number; // 세션 버전 — 올리면 그 사용자의 모든 기기 로그아웃
  e: number; // 만료 (epoch 초)
}

function key(): Buffer | null {
  const base = process.env.AUTH_SECRET || process.env.CRON_SECRET;
  if (!base) return null;
  return createHash("sha256").update(`daddystock-session:${base}`).digest();
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const sign = (body: string, k: Buffer) => createHmac("sha256", k).update(body).digest("base64url");

export function createSessionToken(userId: string, version: number, now = Date.now()): string | null {
  const k = key();
  if (!k) return null;
  const body = b64(JSON.stringify({ u: userId, v: version, e: Math.floor(now / 1000) + SESSION_DAYS * 86400 } satisfies SessionPayload));
  return `${body}.${sign(body, k)}`;
}

/** 서명·만료가 맞으면 내용, 아니면 null */
export function verifySessionToken(token: string | undefined, now = Date.now()): SessionPayload | null {
  const k = key();
  if (!k || !token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body, k));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (typeof p.u !== "string" || typeof p.v !== "number" || typeof p.e !== "number") return null;
    return p.e * 1000 > now ? p : null;
  } catch {
    return null;
  }
}

/** 만료가 RENEW_WHEN_LEFT_DAYS일보다 적게 남았으면 새로 발급 (쓸 때마다 연장) */
export const needsRenewal = (p: SessionPayload, now = Date.now()) => p.e * 1000 - now < RENEW_WHEN_LEFT_DAYS * 86400_000;

export function sessionCookieOptions(secure: boolean) {
  return { httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: SESSION_DAYS * 86400 };
}

// ── 3분 체험(게스트) 표 — 로그인 쿠키와 따로 두고 연장하지 않는다. 내용 모양이 달라({ g }) 로그인 표로는 절대 통하지 않음 ──
export const GUEST_COOKIE = "ds_guest";

export function createGuestToken(guestId: string, now = Date.now()): string | null {
  const k = key();
  if (!k) return null;
  const body = b64(JSON.stringify({ g: guestId, e: Math.floor(now / 1000) + GUEST_SEC }));
  return `${body}.${sign(body, k)}`;
}

export function verifyGuestToken(token: string | undefined, now = Date.now()): { g: string; e: number } | null {
  const k = key();
  if (!k || !token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body, k));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { g?: unknown; e?: unknown };
    return typeof p.g === "string" && isGuestId(p.g) && typeof p.e === "number" && p.e * 1000 > now ? { g: p.g, e: p.e } : null;
  } catch {
    return null;
  }
}

/** 표는 3분이면 끝나지만 쿠키는 하루 남긴다 — 끝난 뒤 들어오면 '체험이 끝났어요'라고 알려 주려고 */
export const guestCookieOptions = (secure: boolean) => ({ httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: 86400 });

// ── 카카오 본인 확인 표시 (10분) — 비밀번호를 잊었을 때 재설정 허용용 ──
export const REAUTH_COOKIE = "ds_kakao_reauth";
const REAUTH_SEC = 600;

export function createReauthToken(userId: string, now = Date.now()): string | null {
  const k = key();
  if (!k) return null;
  const body = b64(JSON.stringify({ r: userId, e: Math.floor(now / 1000) + REAUTH_SEC }));
  return `${body}.${sign(body, k)}`;
}

export function verifyReauthToken(token: string | undefined, userId: string, now = Date.now()): boolean {
  const k = key();
  if (!k || !token) return false;
  const [body, sig] = token.split(".");
  if (!body || !sig) return false;
  const expected = Buffer.from(sign(body, k));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { r?: string; e?: number };
    return p.r === userId && typeof p.e === "number" && p.e * 1000 > now;
  } catch {
    return false;
  }
}

export const reauthCookieOptions = (secure: boolean) => ({ httpOnly: true, secure, sameSite: "lax" as const, path: "/api/auth", maxAge: REAUTH_SEC });

