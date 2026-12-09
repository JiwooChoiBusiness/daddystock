import { NextRequest, NextResponse } from "next/server";
import { sendToMe, unlink } from "@/lib/kakao/api";
import { deleteKakaoUser, getKakaoUser, saveKakaoUser } from "@/lib/kakao/store";
import { DEFAULT_MOVERS_PREFS, MAX_STREAK, MIN_STREAK, type MoversPrefs } from "@/lib/krx/movers";

function sanitizeMovers(raw: unknown): MoversPrefs | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const n = Math.round(Number(r.streakDays));
  const m = (r.markets ?? {}) as Record<string, unknown>;
  if (!Number.isFinite(n) || n < MIN_STREAK || n > MAX_STREAK) return null;
  return {
    enabled: r.enabled !== false,
    streakDays: n,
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
    // 이전 스키마(thresholdPct)로 저장된 설정은 streakDays 기본값으로 보정
    alerts: {
      movers: {
        ...DEFAULT_MOVERS_PREFS,
        ...user.alerts?.movers,
        streakDays: user.alerts?.movers?.streakDays ?? DEFAULT_MOVERS_PREFS.streakDays,
      },
      levels: { enabled: user.alerts?.levels?.enabled !== false },
    },
  });
}

/** 받을 알림 설정 저장 */
export async function PATCH(req: NextRequest) {
  const user = await getKakaoUser(req.nextUrl.searchParams.get("cid") ?? "");
  if (!user) return NextResponse.json({ error: { code: "NOT_CONNECTED" } }, { status: 404 });
  const body = await req.json().catch(() => null);
  // movers(연속 알림)와 levels(목표가·손절가 도달 알림)는 따로 저장할 수 있음
  const movers = body?.movers !== undefined ? sanitizeMovers(body.movers) : user.alerts?.movers;
  if (body?.movers !== undefined && !movers) return NextResponse.json({ error: { code: "INVALID" } }, { status: 400 });
  const levels = body?.levels !== undefined ? { enabled: body.levels?.enabled !== false } : user.alerts?.levels;
  await saveKakaoUser({ ...user, alerts: { ...user.alerts, ...(movers ? { movers } : {}), ...(levels ? { levels } : {}) } });
  return NextResponse.json({ ok: true, alerts: { movers, levels: levels ?? { enabled: true } } });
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
