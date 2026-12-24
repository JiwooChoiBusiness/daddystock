import { NextRequest, NextResponse } from "next/server";
import { siteOrigin } from "@/lib/server/siteOrigin";
import { krxTradingDay } from "@/lib/market/krxCalendar";
import { listKakaoUsers } from "@/lib/kakao/store";
import { DEFAULT_MOVERS_PREFS } from "@/lib/krx/movers";
import { loadMlScores, loadSnapshot } from "@/lib/krx/snapshot";
import { notifyAdmins } from "@/lib/alerts/movers";
import { settleAllPaper } from "@/lib/paper/store";

// 저녁 점검 (Vercel Cron 22시대 GET, Bearer CRON_SECRET) — Claude 앱 없이 서버가 스스로 확인·보충한다.
// 1) 오늘 장 마감 데이터 저장  2) 알림 켠 사람 모두에게 오늘 알림 발송  3) 오늘 ML 점수 계산
// 빠진 게 있으면 해당 작업(/api/cron/evening, /api/cron/ml)을 다시 실행하고, 그런 날에만 관리자에게 요약 카톡.
// 모두 정상이면 조용히 끝난다. ?dry=1: 확인만 (보충·카톡 없음), ?d=YYYYMMDD&force=1: 날짜·시간 조건 무시 (테스트)
// 5) 모의 계좌 정산. 4) 당일 데이터가 확정 전이면 다시 받고, 수급(20시 이후 확정)은 항상 다시 받아 바뀌었으면 ML 점수도 다시 계산 — 조용히 (관리자 카톡 없음)
export const maxDuration = 60;

function afterSeven(now = new Date()): boolean {
  const kst = new Date(now.getTime() + 9 * 3600_000);
  return kst.getUTCHours() >= 19;
}

async function state(basDd: string) {
  const [snap, ml, users] = await Promise.all([loadSnapshot(basDd), loadMlScores(basDd), listKakaoUsers()]);
  const enabled = users.filter((u) => ({ ...DEFAULT_MOVERS_PREFS, ...u.alerts?.movers }).enabled);
  return {
    data: !!snap && snap.basDd === basDd,
    ml: !!ml && ml.basDd === basDd,
    missing: enabled.filter((u) => u.lastMoversDd !== basDd).map((u) => u.nickname),
    total: enabled.length,
  };
}

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  const sp = req.nextUrl.searchParams;
  const dry = sp.get("dry") === "1";
  const force = sp.get("force") === "1";
  const today = krxTradingDay();
  if (!force && !today.open) return NextResponse.json({ ok: true, skipped: today.reason });
  if (!force && !afterSeven()) return NextResponse.json({ ok: true, skipped: "too-early" });
  const d = sp.get("d");
  const basDd = d && /^\d{8}$/.test(d) ? d : today.date.replace(/-/g, "");

  const origin = siteOrigin(req);
  const call = async (path: string) => {
    try {
      const r = await fetch(`${origin}${path}`, { headers: { authorization: auth! }, cache: "no-store", signal: AbortSignal.timeout(25_000) });
      return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
    } catch (e) {
      return { status: 0, body: { error: (e as Error).message } };
    }
  };
  // 확정 종가로 다시 받기 (18시 전 임시 종가가 저장된 경우 → 확정값) + 그날 ML 다시 계산
  const finalize: Record<string, unknown> = {};
  let flowsOk = true;
  if (!dry) {
    const snap = await loadSnapshot(basDd);
    let needMl = false;
    if (snap && snap.source === "portal" && !snap.final) {
      finalize.evening = await call(`/api/cron/evening?d=${basDd}&refresh=1&nosend=1`);
      needMl = true;
    }
    // 수급은 저녁 8시(넥스트레이드 마감) 뒤에야 확정 → 다시 받아 덮어쓰고, 달라졌으면 ML도 다시 계산
    if (snap) {
      const fl = await call(`/api/cron/evening?d=${basDd}&only=flows`);
      finalize.flows = fl;
      flowsOk = fl.body.ok === true;
      if (Number(fl.body.changed ?? 0) > 0) needMl = true;
    }
    if (needMl) finalize.ml = await call(`/api/cron/ml?d=${basDd}`);
    // 모의 계좌 정산 (저녁엔 확정 전이라 못 했으면 여기서)
    finalize.paper = await settleAllPaper().catch((e) => ({ error: (e as Error).message }));
  }

  const before = await state(basDd);
  const okBefore = before.data && before.ml && before.missing.length === 0 && flowsOk;
  if (okBefore || dry) return NextResponse.json({ ok: okBefore, basDd, before, finalize, fixed: false, dry });

  // 보충: 같은 서버의 정기 작업을 다시 부른다 (이미 된 부분은 그대로 건너뜀)
  const steps: Record<string, unknown> = {};
  if (!before.data || before.missing.length > 0) steps.evening = await call(`/api/cron/evening?d=${basDd}${force ? "&force=1" : ""}`);
  if (!before.ml || !before.data) steps.ml = await call(`/api/cron/ml?d=${basDd}`);
  const after = await state(basDd);
  const okAfter = after.data && after.ml && after.missing.length === 0 && flowsOk;

  const md = `${Number(basDd.slice(4, 6))}/${Number(basDd.slice(6, 8))}`;
  const mark = (b: boolean) => (b ? "✅" : "❌");
  const alertLine =
    after.missing.length === 0
      ? `✅ ${after.total}명 모두 받음${before.missing.length ? ` (점검에서 ${before.missing.join(", ")} 보충)` : ""}`
      : `❌ 못 받음: ${after.missing.join(", ")}`;
  const text = [
    `[daddystock 점검] ${md} ${okAfter ? "정기 실행이 일부 빠져서 점검에서 보충했어요." : "아직 해결되지 않은 문제가 있어요."}`,
    `데이터 ${mark(after.data)}${!before.data && after.data ? " (보충)" : ""} · ML ${mark(after.ml)}${!before.ml && after.ml ? " (보충)" : ""}`,
    `알림 ${alertLine}`,
    ...(flowsOk ? [] : ["수급 ❌ 밤에 다시 받기 실패 (저녁 중간값 그대로예요)"]),
  ].join("\n");
  const notified = await notifyAdmins(text, origin);
  return NextResponse.json({ ok: okAfter, basDd, before, after, steps, notified });
}

export const GET = POST;
