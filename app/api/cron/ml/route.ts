import { NextRequest, NextResponse } from "next/server";
import { loadRecentFlowSnapshots, loadRecentSnapshots, saveDerived, saveMlScores } from "@/lib/krx/snapshot";
import { computeDerived } from "@/lib/krx/derived";
import { ensureCorpCodes } from "@/lib/dart/disclosures";
import { scoreDay } from "@/lib/ml/score";

// 일일 ML 점수 계산 (Vercel Cron 20시대·21시대 GET, Bearer CRON_SECRET). ?d=YYYYMMDD 기준일 지정
// 최근 130거래일 시세 + 40일 수급으로 피처 계산(lib/ml/features.ts, Python과 대조 테스트됨) → 등급 저장.
// 원확률도 저장 — 화면에는 등급만 쓰고, 확률 % 노출은 그림자 운영으로 보정을 검증한 뒤.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  const started = Date.now();
  // 260일을 한 번에 읽어: ML 점수는 최근 130일, 종목 지표(이평선·RSI·52주·기간 수익률)는 전체로 계산
  const all = await loadRecentSnapshots(260, d);
  const days = all.slice(-130);
  if (days.length < 80) return NextResponse.json({ ok: false, error: "NOT_ENOUGH_HISTORY", days: days.length }, { status: 409 });
  const flows = await loadRecentFlowSnapshots(40, days[days.length - 1].basDd);
  const result = scoreDay(days, flows);
  await saveMlScores(result);
  const derived = computeDerived(all);
  if (derived) await saveDerived(derived);
  // 공시 도구용 DART 고유번호 표: 7일 넘었으면 새로 받기 (남은 시간 안에서, 실패해도 기존 표 유지)
  const dart = await ensureCorpCodes(Math.max(5_000, 50_000 - (Date.now() - started))).catch((e) => ({ error: String((e as Error).message).slice(0, 80) }));
  const g = (v: number) => result.rows.filter((r) => r.g === v).length;
  return NextResponse.json({ ok: true, dart, basDd: result.basDd, scored: result.rows.length, derived: derived?.rows.length ?? 0, historyDays: all.length, top: g(1), caution: g(-1), days: days.length, flows: flows.length, ms: Date.now() - started });
}

export const GET = POST;
