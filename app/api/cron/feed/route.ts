import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { isTradingDayNow, plannedSteps, runFeed, type FeedStep } from "@/lib/feed/run";

// 인플루언서·소식 수집 (GitHub Actions 매시 10분, Bearer CRON_SECRET 또는 관리자 로그인). 한국 시간에 맞춰 할 일을 고름 — lib/feed/run.ts
// ?steps=youtube,news,digest,summarize,perf : 시간과 상관없이 고른 것만 / ?backfill=1 : 유튜브 최근 50개까지 (처음 채울 때)
// 카톡·알림 없음 — 저장만 함
export const maxDuration = 60;
const ALL: FeedStep[] = ["youtube", "news", "digest", "summarize", "perf"];

export async function POST(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  const asked = (req.nextUrl.searchParams.get("steps") ?? "").split(",").filter((s): s is FeedStep => ALL.includes(s as FeedStep));
  const now = new Date();
  const steps = asked.length ? new Set(asked) : plannedSteps(now, isTradingDayNow(now));
  const started = Date.now();
  const out = await runFeed({ steps, backfill: req.nextUrl.searchParams.get("backfill") === "1", deadline: started + 55_000 });
  console.info(`[feed] ${[...steps].join(",")} ${JSON.stringify(out)} ${Date.now() - started}ms`);
  return NextResponse.json({ ok: true, steps: [...steps], ...out }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = POST;
