import { NextRequest, NextResponse } from "next/server";
import { sendToMe, unlink } from "@/lib/kakao/api";
import { deleteKakaoUser, getKakaoUser, saveKakaoUser } from "@/lib/kakao/store";
import { DEFAULT_MOVERS_PREFS, type MoversPrefs } from "@/lib/krx/movers";

function sanitizeMovers(raw: unknown): MoversPrefs | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const t = Number(r.thresholdPct);
  const m = (r.markets ?? {}) as Record<string, unknown>;
  if (!Number.isFinite(t) || t < 0.5 || t > 30) return null;
  return {
    enabled: r.enabled !== false,
    thresholdPct: Math.round(t * 2) / 2, // 0.5% 단위
    markets: { KOSPI: m.KOSPI !== false, KOSDAQ: m.KOSDAQ !== false },
  };
}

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
    alerts: { movers: { ...DEFAULT_MOVERS_PREFS, ...user.alerts?.movers } },
  });
}

/** 받을 알림 설정 저장 */
export async function PATCH(req: NextRequest) {
  const user = await getKakaoUser(req.nextUrl.searchParams.get("cid") ?? "");
  if (!user) return NextResponse.json({ error: { code: "NOT_CONNECTED" } }, { status: 404 });
  const body = await req.json().catch(() => null);
  const movers = sanitizeMovers(body?.movers);
  if (!movers) return NextResponse.json({ error: { code: "INVALID" } }, { status: 400 });
  await saveKakaoUser({ ...user, alerts: { ...user.alerts, movers } });
  return NextResponse.json({ ok: true, alerts: { movers } });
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
