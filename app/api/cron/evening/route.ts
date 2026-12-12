import { NextRequest, NextResponse } from "next/server";
import { settleAllPaper } from "@/lib/paper/store";
import { krxTradingDay } from "@/lib/market/krxCalendar";
import { kakaoConfigured } from "@/lib/kakao/api";
import { fixEveningCloses } from "@/lib/krx/closeFix";
import { KrxPortalSession, portalConfigured } from "@/lib/krx/dataPortal";
import { HISTORY_DAYS } from "@/lib/krx/movers";
import { loadFlowSnapshot, loadRecentSnapshots, loadSnapshot, saveFlowSnapshot, saveIndexSnapshot, saveSnapshot, saveStockMeta } from "@/lib/krx/snapshot";
import { notifyAdmins, sendMoversAlerts } from "@/lib/alerts/movers";
import { runEveningAlerts } from "@/lib/alerts/priceStore";

// 장 마감 후 당일 데이터 수집 + 카카오톡 알림 — Vercel Cron이 18시대·19시대(?retry=1) GET 호출 (vercel.json).
// 정보데이터시스템 '종가'는 16~18시 시간외 단일가 동안 임시값이라, 18:10 이후(확정 종가)에만 수집·발송한다 (Hobby 크론은 그 시간대 아무 때나 실행 → 18:10 전이면 건너뛰고 19시대 재시도가 보냄).
// 1) 정보데이터시스템에서 당일 시세·수급 저장 (공식 API는 다음 날 08:00에야 줌)  2) 사용자별 연속 상승·하락 알림 발송
// 같은 날짜는 한 번만 보낸다(lastMoversDd). 19시대(retry=1)에도 수집·발송을 못 하면 관리자에게만 '오늘 알림 안 나감' 안내.
// GitHub Actions(evening.yml)는 예비. Bearer CRON_SECRET.
// ?force=1: 휴장일·마감 전 시각이어도 실행 (테스트용, 이미 보낸 날도 다시 보내지는 않음), ?d=YYYYMMDD: 날짜 지정, ?nosend=1: 수집만
// ?test=1&to=닉네임: 그 사람에게만 테스트 발송 (이미 보낸 날이어도 보내고, '보낸 기준일' 기록은 남기지 않음)
// ?refresh=1: 저장된 당일 데이터가 아직 확정 전이면 다시 받아 덮어씀 (18:10 이후 + 야후 종가로 90% 이상 확인됐을 때만 확정)
// 종가: 정보데이터시스템 저녁 값은 넥스트레이드 거래가 섞여 틀림(2026-12-07 확인) → lib/krx/closeFix.ts가 야후 정규장 종가로 바로잡음
// (예전 16시대 수집분처럼) 확정 전 데이터가 저장돼 있으면 재시도(retry=1)·점검에서 확정값으로 다시 받는다.
export const maxDuration = 60;

const kstMinutes = (now = new Date()) => {
  const kst = new Date(now.getTime() + 9 * 3600_000);
  return kst.getUTCHours() * 60 + kst.getUTCMinutes();
};
/** 시간외 단일가(16:00~18:00)가 끝나 정보데이터시스템 '종가'가 정규장 종가로 확정된 뒤 (18:10~) */
const afterFinal = (now = new Date()) => kstMinutes(now) >= 18 * 60 + 10;

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  if (!portalConfigured()) return NextResponse.json({ error: { code: "NOT_CONFIGURED" } }, { status: 503 });
  const force = req.nextUrl.searchParams.get("force") === "1";
  const today = krxTradingDay();
  if (!force && !today.open) return NextResponse.json({ ok: true, skipped: today.reason, date: today.date });
  if (!force && !afterFinal()) return NextResponse.json({ ok: true, skipped: "before-final", date: today.date }); // 18:10 전 — 19시대 재시도가 처리
  const d = req.nextUrl.searchParams.get("d");
  const basDd = d && /^\d{8}$/.test(d) ? d : today.date.replace(/-/g, "");

  // ?only=flows: 수급만 다시 받아 덮어쓰기 (22시대 점검이 부름). 저녁 수급은 넥스트레이드 마감(20시) 전엔 계속 바뀜
  // (2026-12-08 확인: 18:53 저장분이 다음 날과 2,210종목 다름, 20:01 저장분은 완전히 같음)
  if (req.nextUrl.searchParams.get("only") === "flows") {
    try {
      const session = await KrxPortalSession.login();
      const f = await session.dailyFlows(basDd);
      if (f.length === 0) return NextResponse.json({ ok: false, basDd, notReady: true }, { status: 202 });
      const prev = await loadFlowSnapshot(basDd);
      const old = new Map((prev?.rows ?? []).map((r) => [`${r.market}:${r.code}`, r]));
      const same = (a?: [number, number], b?: [number, number]) => (a?.[0] ?? 0) === (b?.[0] ?? 0);
      const changed = f.filter((r) => {
        const o = old.get(`${r.market}:${r.code}`);
        return !o || !same(o.individual, r.individual) || !same(o.foreign, r.foreign) || !same(o.institution, r.institution);
      }).length;
      await saveFlowSnapshot({ basDd, rows: f, savedAt: Date.now() });
      return NextResponse.json({ ok: true, basDd, flows: f.length, changed });
    } catch (e) {
      return NextResponse.json({ ok: false, basDd, error: (e as Error).message }, { status: 502 });
    }
  }

  const retry = req.nextUrl.searchParams.get("retry") === "1";
  const test = req.nextUrl.searchParams.get("test") === "1";
  const only = req.nextUrl.searchParams.get("to") ?? undefined;
  if (test && !only) return NextResponse.json({ error: { code: "TEST_NEEDS_TO" } }, { status: 400 });
  const nosend = req.nextUrl.searchParams.get("nosend") === "1";
  const origin = req.nextUrl.origin;
  const md = `${Number(basDd.slice(4, 6))}/${Number(basDd.slice(6, 8))}`;
  const fail = async (reason: string, status: number, body: Record<string, unknown>) => {
    // 마지막 시도(19시대)에서도 실패하면 관리자에게만 안내
    const notified = retry && !nosend ? await notifyAdmins(`[daddystock] ${md} 장 마감 알림이 나가지 않았어요.
원인: ${reason}
대시보드나 서버 상태를 확인해 주세요.`, origin) : [];
    return NextResponse.json({ ...body, basDd, notified }, { status });
  };

  // 1) 수집 (이미 오늘 저장돼 있으면 재사용 — 재시도 때 로그인 반복 방지)
  let prices = 0;
  let flows = 0;
  let closeFix: { checked: number; fixed: number; of: number } | undefined;
  const existing = await loadSnapshot(basDd);
  const isPast = basDd < today.date.replace(/-/g, "");
  const finalNow = isPast || afterFinal(); // 지난 날짜는 이미 확정
  const refresh = (req.nextUrl.searchParams.get("refresh") === "1" || retry) && !!existing && existing.source === "portal" && !existing.final && finalNow;
  if (!existing || force || refresh) {
    try {
      const session = await KrxPortalSession.login();
      const raw = await session.dailyPrices(basDd);
      if (raw.length === 0) return fail("KRX 당일 데이터가 아직 공개되지 않음", 202, { ok: false, notReady: true });
      // 저녁의 정보데이터시스템 종가는 넥스트레이드 거래가 섞여 계속 바뀜 → 그날이면 야후 정규장 종가로 바로잡음.
      // 90% 이상 확인 못 하면 확정으로 표시하지 않아 22시대 점검이 다시 받는다.
      const fix = isPast ? { rows: raw, checked: 0, fixed: 0 } : await fixEveningCloses(raw, basDd);
      const rows = fix.rows;
      closeFix = { checked: fix.checked, fixed: fix.fixed, of: raw.length };
      const verified = fix.checked >= raw.length * 0.9;
      await saveSnapshot({ basDd, rows, savedAt: Date.now(), source: "portal", final: isPast || (finalNow && verified) });
      prices = rows.length;
      const f = await session.dailyFlows(basDd);
      if (f.length > 0) await saveFlowSnapshot({ basDd, rows: f, savedAt: Date.now() });
      flows = f.length;
      // 업종·PER·PBR·배당, 지수 — 데이터 비서용 (실패해도 알림은 계속)
      try {
        const [meta, idx] = await Promise.all([session.stockMeta(basDd), session.indices(basDd)]);
        if (Object.keys(meta).length) await saveStockMeta({ basDd, savedAt: Date.now(), rows: meta });
        if (idx.length) await saveIndexSnapshot({ basDd, savedAt: Date.now(), rows: idx });
      } catch (e) {
        console.error("[evening] meta/index", e);
      }
    } catch (e) {
      return fail(`KRX 데이터 수집 실패 (${(e as Error).message})`, 502, { error: { code: "KRX_PORTAL_ERROR", message: (e as Error).message } });
    }
  } else {
    prices = existing.rows.length;
  }
  // 모의 계좌 정산 (확정된 날만 — 아니면 22시대 점검·계좌 열 때 다시). 실패해도 알림은 계속
  const paper = await settleAllPaper().catch((e) => ({ error: (e as Error).message }));
  if (nosend || !kakaoConfigured()) return NextResponse.json({ ok: true, basDd, prices, flows, closeFix, refreshed: refresh, paper, sent: "skipped" });

  // 2) 알림 발송 (사람별로 같은 날짜는 한 번만)
  const days = await loadRecentSnapshots(HISTORY_DAYS, basDd);
  const results = await sendMoversAlerts(days, origin, test ? { test: true, force: true, only } : {});
  // 가격 알림 보완: 장중 확인(5분마다)이 빠졌을 때 — 어제까지 정한 알림을 그날 고가·저가로 (시험 실행 땐 안 함). 실패해도 연속 알림 결과는 그대로
  const levelResults = test
    ? "skipped"
    : await runEveningAlerts(basDd, days[days.length - 1]?.rows ?? [], origin).catch((e) => {
        console.error("[price-alerts evening]", e);
        return { error: (e as Error).message };
      });
  const failed = results.filter((r) => r.status === "failed").map((r) => r.nickname);
  if (failed.length > 0 && !test) return fail(`카카오톡 발송 실패 — ${failed.join(", ")} (카카오 연결이 끊겼을 수 있음)`, 200, { ok: false, prices, flows, results });
  return NextResponse.json({ ok: true, basDd, prices, flows, closeFix, paper, results, levelResults });
}

// Vercel Cron은 GET으로 호출한다 (Authorization: Bearer CRON_SECRET 자동 첨부)
export const GET = POST;
