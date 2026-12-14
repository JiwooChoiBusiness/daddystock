// 인플루언서·소식 화면용 순수 함수 — 숫자·시간 표시, '많이 나온 종목' 모으기, 최근 영상 고르기, 대형주 따로 두기
// 2026-12-15 종목 중심으로 바꿈 (예전: 사람별 카드 + 좋게/안 좋게 — 한눈에 안 들어오고 거의 다 '언급만'이었음)
import type { FeedItem, MentionPerf } from "./types";

export const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 10) / 10)}%`;
export const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary");
export function ago(t: number, now: number) {
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 60) return `${m}분 전`;
  if (m < 24 * 60) return `${Math.round(m / 60)}시간 전`;
  const d = new Date(t + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}
export const symbolOf = (m: { code?: string; market?: "KOSPI" | "KOSDAQ" }) => `${m.code}.${m.market === "KOSDAQ" ? "KQ" : "KS"}`;

export type FeedItemView = Pick<FeedItem, "id" | "sourceId" | "url" | "title" | "short" | "publishedAt" | "status" | "summary" | "mentions">;
export interface Channel {
  id: string;
  name: string;
  items: FeedItemView[];
}

export interface BoardMention {
  sourceId: string;
  source: string;
  itemId: string;
  title: string; // 짧은 제목 (없으면 원래 제목)
  url: string;
  at: number;
  reason?: string;
  perf?: MentionPerf;
}
export interface BoardStock {
  code: string;
  name: string;
  market: "KOSPI" | "KOSDAQ";
  channels: number; // 말한 채널 수
  big: boolean; // 대형주 (따로 한 줄로)
  last: number;
  mentions: BoardMention[]; // 새 것부터
}

const H = 3600_000;

/** 같은 채널이 같은 제목으로 또 올린 영상은 한 번만 (2026-12-15 한국경제TV '코스닥 3% 급등…' 두 번). items는 새 것부터 */
export function uniqueItems<T extends { title: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const k = i.title.replace(/\s+/g, "");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** '많이 나온 종목': 최근 하루 영상에서 말한 종목을 채널 수 → 언급 수 → 최근 순으로. 대형주 말고 3개가 안 되면 사흘로 넓힘 (주말·월요일 아침) */
export function stockBoard(chs: Channel[], now: number, big: Set<string>, windows = [24, 72]): { hours: number; stocks: BoardStock[] } {
  let res: { hours: number; stocks: BoardStock[] } = { hours: windows[0], stocks: [] };
  for (const hours of windows) {
    const map = new Map<string, BoardStock>();
    for (const c of chs)
      for (const it of uniqueItems(c.items)) {
        if (it.status !== "done" || it.publishedAt < now - hours * H) continue;
        for (const m of it.mentions ?? []) {
          if (!m.code) continue;
          let s = map.get(m.code);
          if (!s) map.set(m.code, (s = { code: m.code, name: m.name, market: m.market ?? "KOSPI", channels: 0, big: big.has(m.code), last: 0, mentions: [] }));
          if (s.mentions.some((x) => x.itemId === it.id)) continue;
          s.mentions.push({ sourceId: c.id, source: c.name, itemId: it.id, title: it.short ?? it.title, url: it.url, at: it.publishedAt, ...(m.reason ? { reason: m.reason } : {}), ...(m.perf ? { perf: m.perf } : {}) });
          s.last = Math.max(s.last, it.publishedAt);
        }
      }
    const stocks = [...map.values()];
    for (const s of stocks) {
      s.channels = new Set(s.mentions.map((m) => m.sourceId)).size;
      s.mentions.sort((a, b) => b.at - a.at);
    }
    stocks.sort((a, b) => b.channels - a.channels || b.mentions.length - a.mentions.length || b.last - a.last);
    res = { hours, stocks };
    if (stocks.filter((s) => !s.big).length >= 3) break;
  }
  return res;
}

/** 홈 '많이 얘기한 종목' n줄 — 대형주 아닌 것 먼저, 모자라면 대형주 */
export const teaserStocks = (stocks: BoardStock[], n = 3) => [...stocks.filter((s) => !s.big), ...stocks.filter((s) => s.big)].slice(0, n);

/** 최근 영상: 최근 이틀 (모자라면 최근 min개), 새 것부터 */
export function recentVideos(chs: Channel[], now: number, hours = 48, min = 10) {
  const all = chs.flatMap((c) => uniqueItems(c.items.filter((i) => i.status !== "failed")).map((i) => ({ ...i, source: c.name }))).sort((a, b) => b.publishedAt - a.publishedAt);
  const fresh = all.filter((i) => i.publishedAt >= now - hours * H);
  return fresh.length >= min ? fresh : all.slice(0, min);
}

/** 채널마다 per개씩 먼저 (시간 순 유지), 나머지는 뒤로 — 영상을 많이 올리는 채널(한국경제TV 하루 40개 안팎)이 목록을 다 차지하지 않게 */
export function spreadBySource<T extends { source: string }>(vs: T[], per = 2): T[] {
  const n = new Map<string, number>();
  const first: T[] = [];
  const rest: T[] = [];
  for (const v of vs) {
    const k = n.get(v.source) ?? 0;
    (k < per ? first : rest).push(v);
    n.set(v.source, k + 1);
  }
  return [...first, ...rest];
}

/** 대형주: 시가총액 상위 n개 (넘겨주는 rows는 개별 종목만). 시총이 없는 옛 자료면 삼성전자·SK하이닉스
 *  — 어느 시황 영상에나 나와서 '많이 나온 종목' 맨 위를 늘 차지하던 것 (2026-12-14 삼성전자 3채널 9번) */
export function bigCaps(rows: { code: string; mktcap?: number }[], n = 2): Set<string> {
  const withCap = rows.filter((r) => (r.mktcap ?? 0) > 0);
  if (withCap.length < n) return new Set(["005930", "000660"]);
  return new Set(withCap.sort((a, b) => b.mktcap! - a.mktcap!).slice(0, n).map((r) => r.code));
}
