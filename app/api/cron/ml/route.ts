import { NextRequest, NextResponse } from "next/server";
import { loadRecentFlowSnapshots, loadRecentSnapshots, saveMlScores } from "@/lib/krx/snapshot";
import { scoreDay } from "@/lib/ml/score";

// 일일 ML 점수 계산 (Vercel Cron 17시대·19시대 GET, Bearer CRON_SECRET). ?d=YYYYMMDD 기준일 지정
// 최근 130거래일 시세 + 40일 수급으로 피처 계산(lib/ml/features.ts, Python과 대조 테스트됨) → 등급 저장.
// 원확률도 저장 — 화면에는 등급만 쓰고, 확률 % 노출은 그림자 운영으로 보정을 검증한 뒤.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  const started = Date.now();
  const days = await loadRecentSnapshots(130, d);
  if (days.length < 80) return NextResponse.json({ ok: false, error: "NOT_ENOUGH_HISTORY", days: days.length }, { status: 409 });
  const flows = await loadRecentFlowSnapshots(40, days[days.length - 1].basDd);
  const result = scoreDay(days, flows);
  await saveMlScores(result);
  const g = (v: number) => result.rows.filter((r) => r.g === v).length;
  return NextResponse.json({ ok: true, basDd: result.basDd, scored: result.rows.length, top: g(1), caution: g(-1), days: days.length, flows: flows.length, ms: Date.now() - started });
}

export const GET = POST;
