import { NextRequest, NextResponse } from "next/server";
import { krxTradingDay, previousKrxTradingDay } from "@/lib/market/krxCalendar";
import { kakaoConfigured, sendToMe } from "@/lib/kakao/api";
import { listKakaoUsers, saveKakaoUser } from "@/lib/kakao/store";
import { fetchKrxDaily, krxConfigured, KrxApiError } from "@/lib/krx/openapi";
import { loadSnapshot, saveSnapshot } from "@/lib/krx/snapshot";
import { buildMoversMessage, DEFAULT_MOVERS_PREFS, selectMovers, type MoversPrefs } from "@/lib/krx/movers";

// 국장 개장일 오전 8시 10분 카카오톡 알림 (GitHub Actions가 호출).
// KRX OPEN API는 전 영업일 데이터를 당일 08:00에 공개 → 그 직후 발송.
// 응답 notReady=true면 아직 공개 전 — 워크플로가 몇 분 뒤 재시도한다.
// ?dry=1  : 발송 없이 판정·메시지 미리보기만
// ?force=1: 휴장일이어도 / 이미 보낸 기준일이어도 발송 (테스트용)
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  if (!kakaoConfigured() || !krxConfigured()) {
    return NextResponse.json({ error: { code: "NOT_CONFIGURED", kakao: kakaoConfigured(), krx: krxConfigured() } }, { status: 503 });
  }

  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const force = req.nextUrl.searchParams.get("force") === "1";
  const today = krxTradingDay();
  if (!today.open && !force) return NextResponse.json({ ok: true, skipped: today.reason, date: today.date });

  // 기준일 = 오늘 이전 마지막 개장일 (?d=YYYYMMDD로 지정 가능 — 테스트용)
  const basDd = req.nextUrl.searchParams.get("d") ?? previousKrxTradingDay().replace(/-/g, "");
  if (!/^\d{8}$/.test(basDd)) return NextResponse.json({ error: { code: "BAD_DATE" } }, { status: 400 });

  // 시세: 이미 받아 둔 스냅샷이 있으면 재사용 (재시도·여러 사용자 공용)
  let snapshot = await loadSnapshot(basDd);
  if (!snapshot) {
    try {
      const [kospi, kosdaq] = await Promise.all([fetchKrxDaily("KOSPI", basDd), fetchKrxDaily("KOSDAQ", basDd)]);
      if (kospi.length === 0 && kosdaq.length === 0) {
        return NextResponse.json({ ok: false, notReady: true, basDd }, { status: 202 });
      }
      snapshot = { basDd, rows: [...kospi, ...kosdaq], savedAt: Date.now() };
      if (!dry) await saveSnapshot(snapshot);
    } catch (e) {
      const status = e instanceof KrxApiError ? e.status : 502;
      return NextResponse.json({ error: { code: "KRX_ERROR", status, message: (e as Error).message } }, { status: 502 });
    }
  }

  const users = await listKakaoUsers();
  const origin = req.nextUrl.origin;
  const results: { nickname: string; status: "sent" | "skipped" | "off" | "failed" | "preview"; preview?: string }[] = [];

  for (const user of users) {
    const prefs: MoversPrefs = { ...DEFAULT_MOVERS_PREFS, ...user.alerts?.movers };
    if (!prefs.enabled) {
      results.push({ nickname: user.nickname, status: "off" });
      continue;
    }
    if (user.lastMoversDd === basDd && !force) {
      results.push({ nickname: user.nickname, status: "skipped" });
      continue;
    }
    const text = buildMoversMessage(basDd, selectMovers(snapshot.rows, prefs), prefs.thresholdPct);
    const markets = (["KOSPI", "KOSDAQ"] as const).filter((m) => prefs.markets[m]).join(",");
    const url = `${origin}/movers?d=${basDd}&t=${prefs.thresholdPct}&m=${markets}`;
    if (dry) {
      results.push({ nickname: user.nickname, status: "preview", preview: text });
      continue;
    }
    try {
      const fresh = await sendToMe(user, { text, url, buttonTitle: "전체 보기" });
      await saveKakaoUser({ ...fresh, lastSentAt: Date.now(), lastMoversDd: basDd });
      results.push({ nickname: user.nickname, status: "sent" });
    } catch {
      results.push({ nickname: user.nickname, status: "failed" }); // 토큰 만료 등 — 재연결 필요
    }
  }

  return NextResponse.json({ ok: true, basDd, rows: snapshot.rows.length, results, calendarStale: !!today.calendarStale });
}
