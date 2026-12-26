import { NextRequest, NextResponse } from "next/server";
import { loadMlScores, loadRecentFlowSnapshots, loadRecentSnapshots, mlDates, saveDerived, saveMlRecent, saveMlScores, saveTurns } from "@/lib/krx/snapshot";
import { recentMl1 } from "@/lib/ml/scorecard";
import { computeDerived } from "@/lib/krx/derived";
import { computeTurns } from "@/lib/krx/turns";
import { scoreDay } from "@/lib/ml/score";
import { prepareOperation } from "@/lib/ml/monitor";
import { publishedGrades, gradeValue } from "@/lib/ml/orchestrator";
import { checkPrices, flowsReady } from "@/lib/ml/trading";
import { krxTradingDay } from "@/lib/market/krxCalendar";

// 일일 ML 점수 계산 (Vercel Cron 20시대·21시대 GET, Bearer CRON_SECRET). ?d=YYYYMMDD 기준일 지정
// 최근 130거래일 시세 + 40일 수급으로 피처 계산(lib/ml/features.ts, Python과 대조 테스트됨) → 등급 저장.
// 원확률도 저장 — 화면에는 등급만 쓰고, 확률 % 노출은 그림자 운영으로 보정을 검증한 뒤.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  const today = krxTradingDay();
  const d = req.nextUrl.searchParams.get("d") ?? today.date.replaceAll("-", "");
  if (!/^\d{8}$/.test(d)) return NextResponse.json({ ok: false, error: "INVALID_DATE" }, { status: 400 });
  if (!today.open && !req.nextUrl.searchParams.has("d")) return NextResponse.json({ ok: true, skipped: today.reason });
  const started = Date.now();
  // 260일을 한 번에 읽어: ML 점수는 최근 130일, 종목 지표(이평선·RSI·52주·기간 수익률)는 전체로 계산
  const all = await loadRecentSnapshots(260, d);
  const days = all.slice(-130);
  const problem = checkPrices(days, d);
  if (problem) return NextResponse.json({ ok: false, error: problem, basDd: d, days: days.length }, { status: 409 });
  // 시세 기반 지표는 수급 수집 실패와 무관하게 갱신한다.
  const derived = computeDerived(all);
  if (derived) await saveDerived(derived);
  // OBV·MACD 전환도 시세만 쓴다. 여기서 실패해도 ML 점수는 계속
  const turns = computeTurns(all);
  const turnsSaved = turns ? await saveTurns(turns).then(() => true, (e) => (console.error("[ml] turns", e), false)) : false;
  // ML1은 최근 40일 수급, ML2(그림자 운영)는 최근 60일 일별 값 + 거래대금 기준선용 20일 더
  const flows2 = await loadRecentFlowSnapshots(60, days[days.length - 1].basDd);
  const flows = flows2.slice(-40);
  if (!flowsReady(days, flows, 40)) {
    return NextResponse.json({ ok: false, error: "INCOMPLETE_FLOWS", basDd: d, flows: flows.length }, { status: 409 });
  }
  const complete = flowsReady(days, flows2, 60);
  const result = scoreDay(days, flows, complete ? flows2 : undefined);
  if (!result.rows.length) return NextResponse.json({ ok: false, error: "NO_SCORES", basDd: d }, { status: 409 });
  result.operation = await prepareOperation(result, all);
  result.savedAt = Date.now();
  const publication = await saveMlScores(result);
  // 종목 [ML] 카드의 '최근 성적' 한 줄: 최근 10번 예측(5일 지난 것)의 실제 결과
  const recent = publication === "published" ? await recentMl1(all, await mlDates(), (dd) => loadMlScores(dd)).catch(() => null) : null;
  if (recent) await saveMlRecent(recent);
  const active = publishedGrades(result);
  const g = (v: number) => result.rows.filter(r => (active ? gradeValue(active.get(r.code)!.state) : r.g) === v).length;
  const ml2 = result.rows.filter((r) => r.p2 != null).length;
  return NextResponse.json({ ok: true, publication, ml2, ml2Skipped: ml2 ? undefined : complete ? "INFERENCE_FAILED" : "INCOMPLETE_FLOWS",
    ml3: result.inputs?.ml3, ml4: result.inputs?.ml4, operation: publication === "published" ? result.operation : undefined,
    recent, basDd: result.basDd, scored: result.rows.length, derived: derived?.rows.length ?? 0, turns: turnsSaved ? turns!.rows.length : 0, historyDays: all.length, top: g(1), caution: g(-1), days: days.length, flows: flows.length, ms: Date.now() - started });
}

export const GET = POST;
