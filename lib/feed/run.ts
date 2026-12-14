// 인플루언서·소식 예약 작업 (서버 전용) — GitHub Actions가 매시 10분에 /api/cron/feed 를 부르면 한국 시간에 맞춰 할 일을 고름.
// 유튜브 새 영상: 평일 08·12·19시, 휴장일 12시 / 시장 소식: 평일 09~16시 매시 + 19시, 휴장일 12시
// 요약: 매번 (밀린 것 몇 개씩) / 맞았는지 계산: 개장일 19시·22시 (저녁 수집·점검 뒤)
import { loadCtx } from "@/lib/assistant/tools";
import { adjustedCloses } from "@/lib/assistant/historyConds";
import { loadRecentIndexSnapshots } from "@/lib/krx/snapshot";
import { krxTradingDay } from "@/lib/market/krxCalendar";
import { reportConfigured } from "@/lib/report/llm";
import { latestRows } from "@/lib/lab/data";
import { latestVideos, resolveChannel, searchNews, youtubeConfigured } from "./fetchers";
import { summarizeItem } from "./summarize";
import { baseDay, mentionPerf, sourceStats, type FeedStep } from "./parse";
export { plannedSteps, type FeedStep } from "./parse";
import { loadItems, loadNews, loadSources, loadStats, saveItems, saveNews, saveSources, saveStats } from "./store";
import { MARKET_NEWS_QUERIES, type FeedItem } from "./types";

const MAX_SUMMARIZE = 18;
const PARALLEL = 3; // 한 번에 3개씩 (한 개에 10초 안팎이라 하나씩이면 한 번에 5개뿐 — 2026-12-14 첫 수집)

export async function runFeed(opts: { steps: Set<FeedStep>; backfill?: boolean; deadline: number }) {
  const out: Record<string, unknown> = {};
  const sources = (await loadSources()).filter((s) => s.active);

  if (opts.steps.has("youtube")) {
    if (!youtubeConfigured()) out.youtube = "건너뜀 — 유튜브 키 없음";
    else {
      const all = await loadSources();
      const added: Record<string, number> = {};
      for (const s of sources) {
        try {
          if (!s.uploads) {
            const r = await resolveChannel(s);
            if (!r?.uploads) {
              added[s.id] = -1; // 채널 못 찾음 — 관리자 화면에서 채널 id를 넣어 줌
              continue;
            }
            Object.assign(s, r);
            Object.assign(all.find((x) => x.id === s.id)!, r);
          }
          const fresh = await latestVideos(s, opts.backfill ? 50 : 10);
          const items = await loadItems(s.id);
          const have = new Set(items.map((i) => i.id));
          const newOnes = fresh.filter((f) => !have.has(f.id));
          if (newOnes.length) await saveItems(s.id, [...newOnes, ...items]);
          added[s.id] = newOnes.length;
        } catch (e) {
          console.error("[feed] youtube", s.id, e);
          added[s.id] = -2;
        }
      }
      await saveSources(all);
      out.youtube = added;
    }
  }

  if (opts.steps.has("news")) {
    // 구글 뉴스 RSS (키 없음). 같은 기사는 id로, 다른 검색어에서 같은 제목이 또 오면 제목으로 거름
    const news = await loadNews();
    const have = new Set(news.map((n) => n.id));
    const titles = new Set(news.map((n) => n.title));
    let n = 0;
    for (const q of MARKET_NEWS_QUERIES) {
      try {
        for (const it of await searchNews(q)) {
          if (have.has(it.id) || titles.has(it.title)) continue;
          have.add(it.id);
          titles.add(it.title);
          news.push(it);
          n++;
        }
      } catch (e) {
        console.error("[feed] news", q, e);
      }
    }
    await saveNews(news);
    out.news = n;
  }

  if (opts.steps.has("summarize")) {
    if (!reportConfigured()) out.summarize = "건너뜀 — AI 키 없음";
    else {
      const bySource = new Map<string, FeedItem[]>();
      for (const s of sources) bySource.set(s.id, await loadItems(s.id));
      const queue = [...bySource.values()].flat().filter((i) => i.status === "pending").sort((a, b) => b.publishedAt - a.publishedAt);
      const rows = queue.length ? await latestRows() : [];
      let done = 0;
      const one = async (it: FeedItem) => {
        const name = sources.find((s) => s.id === it.sourceId)?.name ?? "";
        try {
          const r = await summarizeItem(it, name, rows);
          Object.assign(it, { ...r, status: "done", summarizedAt: Date.now(), desc: "" }); // 설명은 요약에만 씀 — 저장 공간 아끼기
          done++;
        } catch (e) {
          console.error("[feed] summarize", it.id, e);
          it.tries = (it.tries ?? 0) + 1;
          if (it.tries >= 3) {
            it.status = "failed";
            it.desc = "";
          }
        }
      };
      // 묶음마다 바로 저장 — 함수 시간 제한(60초)에 걸려도 그때까지 한 건 남게
      for (let i = 0; i < queue.length && done < MAX_SUMMARIZE && Date.now() < opts.deadline - 15_000; i += PARALLEL) {
        const batch = queue.slice(i, i + PARALLEL);
        await Promise.all(batch.map(one));
        for (const id of new Set(batch.map((b) => b.sourceId))) await saveItems(id, bySource.get(id)!);
      }
      out.summarize = { done, left: queue.filter((q) => q.status === "pending").length };
    }
  }

  if (opts.steps.has("perf")) {
    const ctx = await loadCtx();
    const days = ctx.longDays ? await ctx.longDays(260) : ctx.days;
    const dayList = days.map((d) => d.basDd);
    const idxSnaps = await loadRecentIndexSnapshots(260).catch(() => []);
    const idx = { KOSPI: new Map<string, number>(), KOSDAQ: new Map<string, number>() };
    for (const s of idxSnaps)
      for (const r of s.rows)
        if ((r.family === "KOSPI" && r.name === "코스피") || (r.family === "KOSDAQ" && r.name === "코스닥")) idx[r.family].set(s.basDd, r.close);
    const all = new Map<string, FeedItem[]>();
    const codes = new Set<string>();
    for (const s of sources) {
      const items = await loadItems(s.id);
      all.set(s.id, items);
      for (const it of items) for (const m of it.mentions ?? []) if (m.code) codes.add(m.code);
    }
    // 종목별 수정 종가 (언급된 종목만)
    const raw = new Map<string, { dd: string; close: number; chg: number }[]>();
    for (const d of days) for (const r of d.rows) if (codes.has(r.code) && r.close) (raw.get(r.code) ?? raw.set(r.code, []).get(r.code)!).push({ dd: d.basDd, close: r.close, chg: r.changePct });
    const series = new Map<string, Map<string, number>>();
    for (const [code, xs] of raw) {
      const A = adjustedCloses(xs.map((x) => x.close), xs.map((x) => x.chg));
      series.set(code, new Map(xs.map((x, i) => [x.dd, A[i]])));
    }
    const stats = await loadStats();
    const at = dayList[dayList.length - 1] ?? "";
    let n = 0;
    for (const [sid, items] of all) {
      for (const it of items)
        for (const m of it.mentions ?? []) {
          if (!m.code) continue;
          const base = baseDay(it.publishedAt, dayList);
          const p = base ? mentionPerf(base, dayList, series.get(m.code) ?? new Map(), idx[m.market ?? "KOSPI"]) : null;
          if (p) {
            m.perf = p;
            n++;
          }
        }
      await saveItems(sid, items);
      stats[sid] = sourceStats(items.flatMap((i) => i.mentions ?? []), at);
    }
    await saveStats(stats);
    out.perf = { mentions: n, at };
  }
  return out;
}

export const isTradingDayNow = (now = new Date()) => krxTradingDay(now).open;
