// 유튜브(공식 Data API v3)·구글 뉴스 RSS 가져오기 (서버 전용). 유튜브 키가 없으면 youtubeConfigured() = false — 예약 작업이 건너뜀.
// 키(Vercel 환경 변수, 사용자가 직접 넣음): YOUTUBE_API_KEY. 소식은 키 없음 (네이버 검색 API는 2026-07-31부터 개발자센터 신규 신청 막힘 → NAVER API HUB로 옮겨 감)
import type { FeedItem, FeedSource, NewsItem } from "./types";
import { itemsFromYoutube, newsFromRss } from "./parse";

const YT = "https://www.googleapis.com/youtube/v3";
export const youtubeConfigured = () => !!process.env.YOUTUBE_API_KEY;

async function yt<T>(path: string, params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ ...params, key: process.env.YOUTUBE_API_KEY ?? "" });
  const r = await fetch(`${YT}/${path}?${qs}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`youtube ${path} ${r.status}`);
  return (await r.json()) as T;
}

/** 채널 찾기 (검색 100단위 — 사람마다 한 번만) + 업로드 재생목록 */
export async function resolveChannel(s: FeedSource): Promise<Pick<FeedSource, "channelId" | "channelTitle" | "uploads"> | null> {
  let channelId = s.channelId;
  if (!channelId) {
    const found = await yt<{ items?: { id?: { channelId?: string } }[] }>("search", { part: "snippet", type: "channel", maxResults: "1", q: s.query, regionCode: "KR" });
    channelId = found.items?.[0]?.id?.channelId;
    if (!channelId) return null;
  }
  const ch = await yt<{ items?: { snippet?: { title?: string }; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] }>("channels", { part: "snippet,contentDetails", id: channelId });
  const c = ch.items?.[0];
  if (!c) return null;
  return { channelId, channelTitle: c.snippet?.title, uploads: c.contentDetails?.relatedPlaylists?.uploads };
}

/** 최근 업로드 (1단위) */
export async function latestVideos(s: FeedSource, max = 10): Promise<FeedItem[]> {
  if (!s.uploads) return [];
  const json = await yt<Parameters<typeof itemsFromYoutube>[0]>("playlistItems", { part: "snippet,contentDetails", playlistId: s.uploads, maxResults: String(Math.min(50, max)) });
  return itemsFromYoutube(json, s.id);
}

/** 시장 소식: 구글 뉴스 RSS (키 없음, 최근 하루). 개인용 약관이라 공개 배포 때 NAVER API HUB 등으로 바꿀지 확인 (메모 feed-public-tone) */
export const newsConfigured = () => true;
export async function searchNews(query: string, max = 30): Promise<NewsItem[]> {
  const qs = new URLSearchParams({ q: `${query} when:1d`, hl: "ko", gl: "KR", ceid: "KR:ko" });
  const r = await fetch(`https://news.google.com/rss/search?${qs}`, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`google news ${r.status}`);
  return newsFromRss(await r.text(), query)
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, max);
}
