// 인플루언서·소식 순수 함수 — 구글 뉴스 RSS 정리, 유튜브 응답 읽기, 종목 이름 → 코드, 기준일, 언급 뒤 성과·사람별 집계
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { FeedItem, Mention, MentionPerf, NewsItem, SourceStats, StanceStats } from "./types";

const ENTITIES: Record<string, string> = { "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&#39;": "'", "&apos;": "'", "&nbsp;": " " };
export const cleanText = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&(quot|amp|lt|gt|#39|apos|nbsp);/g, (m) => ENTITIES[m] ?? m).replace(/\s+/g, " ").trim();

const tagText = (s: string, name: string) => (s.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? "").replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1");

/** 구글 뉴스 RSS → 소식 (2026-12-14: 네이버 검색 API가 개발자센터 신규 신청을 막아 키 없는 RSS로). 제목 끝의 ' - 언론사'는 떼고 언론사는 따로 */
export function newsFromRss(xml: string, query: string): NewsItem[] {
  const out: NewsItem[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    const src = cleanText(tagText(it, "source"));
    const press = /^https?:\/\//.test(src) ? src.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "") : src; // 이름 대신 주소만 올 때
    let title = cleanText(tagText(it, "title"));
    for (const tail of [src, press]) if (tail && title.endsWith(` - ${tail}`)) title = title.slice(0, -(tail.length + 3)).trim();
    const url = cleanText(tagText(it, "link"));
    if (!title || !/^https?:\/\//.test(url)) continue;
    out.push({ id: cleanText(tagText(it, "guid")) || url, title, url, press, publishedAt: Date.parse(cleanText(tagText(it, "pubDate"))) || Date.now(), desc: "", query });
  }
  return out;
}

/** 유튜브 업로드 목록(playlistItems) → 새 영상 */
export function itemsFromYoutube(json: { items?: { snippet?: { title?: string; description?: string; publishedAt?: string; resourceId?: { videoId?: string } }; contentDetails?: { videoId?: string; videoPublishedAt?: string } }[] }, sourceId: string): FeedItem[] {
  const out: FeedItem[] = [];
  for (const it of json.items ?? []) {
    const id = it.contentDetails?.videoId ?? it.snippet?.resourceId?.videoId;
    const title = it.snippet?.title ?? "";
    if (!id || !title || title === "Private video" || title === "Deleted video") continue;
    out.push({
      id,
      sourceId,
      url: `https://www.youtube.com/watch?v=${id}`,
      title,
      publishedAt: Date.parse(it.contentDetails?.videoPublishedAt ?? it.snippet?.publishedAt ?? "") || Date.now(),
      desc: (it.snippet?.description ?? "").slice(0, 1500),
      status: "pending",
    });
  }
  return out;
}

/** AI가 뽑은 종목 이름 → 우리 종목 (개별 종목만, 같은 이름 우선 — 비슷한 이름은 한쪽이 다른 쪽을 포함할 때만) */
export function matchStock(rows: KrxDailyRow[], name: string, isStock: (r: KrxDailyRow) => boolean): { code: string; name: string; market: "KOSPI" | "KOSDAQ" } | null {
  const n = name.replace(/\s+/g, "").toLowerCase();
  if (n.length < 2) return null;
  const pool = rows.filter(isStock);
  const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();
  const exact = pool.find((r) => norm(r.name) === n);
  const hit = exact ?? pool.filter((r) => norm(r.name).startsWith(n) || n.startsWith(norm(r.name))).sort((a, b) => (b.tradeValue ?? 0) - (a.tradeValue ?? 0))[0];
  if (!hit || (!exact && Math.abs(norm(hit.name).length - n.length) > 4)) return null;
  return { code: hit.code, name: hit.name, market: hit.market === "KOSDAQ" ? "KOSDAQ" : "KOSPI" };
}

/** 기준일: 언급을 보고 그날 종가로 살 수 있었던 날 — 개장일 15:20 전에 올라왔으면 그날, 아니면 다음 개장일. tradingDays = 시세가 있는 날(오름차순) */
export function baseDay(publishedAt: number, tradingDays: string[]): string | null {
  const k = new Date(publishedAt + 9 * 3600_000);
  const dd = k.toISOString().slice(0, 10).replace(/-/g, "");
  const mins = k.getUTCHours() * 60 + k.getUTCMinutes();
  if (tradingDays.includes(dd) && mins < 15 * 60 + 20) return dd;
  return tradingDays.find((d) => d > dd) ?? null;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** 언급 뒤 성과: 종목 수정 종가·지수 종가(날짜 → 값)로 1·5·20거래일 뒤와 지금까지 */
export function mentionPerf(base: string, days: string[], stock: Map<string, number>, index: Map<string, number>): MentionPerf | null {
  const b = days.indexOf(base);
  const s0 = stock.get(base);
  if (b < 0 || !s0) return null;
  const i0 = index.get(base);
  const at = days[days.length - 1];
  const p: MentionPerf = { base, at };
  const set = (h: number, key: "1" | "5" | "20") => {
    const d = days[b + h];
    const s = d ? stock.get(d) : undefined;
    if (!s) return;
    p[`r${key}`] = r2((s / s0 - 1) * 100);
    const i = d ? index.get(d) : undefined;
    if (i && i0) p[`i${key}`] = r2((i / i0 - 1) * 100);
  };
  set(1, "1");
  set(5, "5");
  set(20, "20");
  const last = [...days].reverse().find((d) => d >= base && stock.get(d));
  if (last && last !== base) {
    p.rNow = r2((stock.get(last)! / s0 - 1) * 100);
    const i = index.get(last);
    if (i && i0) p.iNow = r2((i / i0 - 1) * 100);
  }
  return p;
}

const emptyStats = (): StanceStats => ({ n: 0, n5: 0, up5: 0, avg5: 0, idx5: 0 });

/** 사람별 집계: 긍정·부정 언급 수, 5거래일 뒤 오른 비율·평균, 같은 기간 지수 평균 */
export function sourceStats(mentions: Mention[], at: string): SourceStats {
  const pos = emptyStats();
  const neg = emptyStats();
  let neu = 0;
  const sum = { pos: { r: 0, i: 0 }, neg: { r: 0, i: 0 } };
  for (const m of mentions) {
    if (!m.code) continue;
    if (m.stance === "neu") {
      neu++;
      continue;
    }
    const s = m.stance === "pos" ? pos : neg;
    s.n++;
    if (m.perf?.r5 != null) {
      s.n5++;
      if (m.perf.r5 > 0) s.up5++;
      sum[m.stance].r += m.perf.r5;
      sum[m.stance].i += m.perf.i5 ?? 0;
    }
  }
  for (const k of ["pos", "neg"] as const) {
    const s = k === "pos" ? pos : neg;
    if (s.n5) {
      s.avg5 = r2(sum[k].r / s.n5);
      s.idx5 = r2(sum[k].i / s.n5);
    }
  }
  return { pos, neg, neu, at };
}

// 예약 작업: 지금 (한국 시간) 할 일 — 유튜브 평일 08·12·19시(휴장일 12시), 소식 평일 09~16시 매시 + 19시(휴장일 12시), 요약 매번, 맞았는지 개장일 19·22시
export type FeedStep = "youtube" | "news" | "summarize" | "perf";

export function plannedSteps(now: Date, tradingDay: boolean): Set<FeedStep> {
  const h = new Date(now.getTime() + 9 * 3600_000).getUTCHours();
  const s = new Set<FeedStep>(["summarize"]);
  if (tradingDay ? [8, 12, 19].includes(h) : h === 12) s.add("youtube");
  if (tradingDay ? (h >= 9 && h <= 16) || h === 19 : h === 12) s.add("news");
  if (tradingDay && (h === 19 || h === 22)) s.add("perf");
  return s;
}

