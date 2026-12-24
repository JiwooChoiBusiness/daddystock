import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { clientIp, currentAccount } from "@/lib/auth/current";
import { GUEST_SEC } from "@/lib/auth/guest";
import { guestStartLimit } from "@/lib/auth/guestLimit";
import { createGuestToken, GUEST_COOKIE, guestCookieOptions, verifyGuestToken } from "@/lib/auth/session";

// 3분 체험 시작 (로그인 화면의 [3분 체험하기]). 계정을 만들지 않고 서명된 표만 준다 — 연장 없음.
// 이미 로그인한 사람이면 그대로 두고(member), 체험 중이면 남은 시간만 알려 준다(fresh: false)
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  if (await currentAccount(req)) return NextResponse.json({ ok: true, member: true }, { headers: NO_STORE });
  const now = Date.now();
  const cur = verifyGuestToken(req.cookies.get(GUEST_COOKIE)?.value, now);
  if (cur) return NextResponse.json({ ok: true, fresh: false, ms: cur.e * 1000 - now }, { headers: NO_STORE });

  const full = await guestStartLimit(clientIp(req));
  if (full) return NextResponse.json({ error: { code: "TOO_MANY", message: full } }, { status: 429, headers: NO_STORE });
  const token = createGuestToken(`g_${randomBytes(8).toString("hex")}`, now);
  if (!token) return NextResponse.json({ error: { code: "NOT_CONFIGURED", message: "체험 설정이 아직 안 됐어요" } }, { status: 503, headers: NO_STORE });
  const res = NextResponse.json({ ok: true, fresh: true, ms: GUEST_SEC * 1000 }, { headers: NO_STORE });
  res.cookies.set(GUEST_COOKIE, token, guestCookieOptions(req.nextUrl.protocol === "https:"));
  return res;
}
