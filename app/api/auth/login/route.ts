import { NextRequest, NextResponse } from "next/server";
import { clientIp, setSessionCookie } from "@/lib/auth/current";
import { normalizeLoginId, verifyPassword } from "@/lib/auth/password";
import { findByLoginId } from "@/lib/auth/users";
import { hitCounter, storeEnabled } from "@/lib/server/objectStore";

// 아이디·비밀번호 로그인. 비밀번호는 응답·로그·저장 어디에도 남기지 않는다.
// 계속 틀리면 잠시 막음: 접속(IP)당 15분 20회, 아이디당 15분 8회
const FAIL = { error: { code: "BAD_CREDENTIALS", message: "아이디 또는 비밀번호가 맞지 않아요" } };

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { loginId?: unknown; password?: unknown };
  const loginId = typeof body.loginId === "string" ? normalizeLoginId(body.loginId) : null;
  const password = typeof body.password === "string" ? body.password : "";

  if (storeEnabled()) {
    const slot = Math.floor(Date.now() / 900_000);
    const [perIp, perId] = await Promise.all([
      hitCounter(`rl:login:ip:${clientIp(req)}:${slot}`, 900),
      loginId ? hitCounter(`rl:login:id:${loginId}:${slot}`, 900) : Promise.resolve(0),
    ]);
    if (perIp > 20 || perId > 8) {
      return NextResponse.json({ error: { code: "TOO_MANY", message: "시도가 많아 잠시 막았어요. 15분 뒤에 다시 해주세요." } }, { status: 429 });
    }
  }

  if (!loginId || !password) return NextResponse.json(FAIL, { status: 401 });
  const account = await findByLoginId(loginId);
  // 계정이 없어도 같은 시간이 걸리게 해시 비교를 한 번 한다 (아이디 존재 여부를 시간으로 추측 못 하게)
  const ok = await verifyPassword(password, account?.passwordHash ?? "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA");
  if (!account || !ok || account.status !== "active") return NextResponse.json(FAIL, { status: 401 });

  const res = NextResponse.json({ ok: true });
  if (!setSessionCookie(res, req, account)) {
    return NextResponse.json({ error: { code: "NOT_CONFIGURED", message: "로그인 설정이 아직 안 됐어요" } }, { status: 503 });
  }
  return res;
}
