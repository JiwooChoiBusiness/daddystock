// 유튜브(공식 Data API v3)·네이버 뉴스 검색 API 가져오기 (서버 전용). 키가 없으면 configured() = false — 예약 작업이 건너뜀.
// 키(Vercel 환경 변수, 사용자가 직접 넣음): YOUTUBE_API_KEY / NAVER_CLIENT_ID · NAVER_CLIENT_SECRET
import type { FeedItem, FeedSource, NewsItem } from "./types";
import { itemsFromYoutube, newsFromNaver } from "./parse";

const YT = "https://www.googleapis.com/youtube/v3";
export const youtubeConfigured = () => !!process.env.YOUTUBE_API_KEY;
export const naverConfigured = () => !!process.env.NAVER_CLIENT_ID && !!process.env.NAVER_CLIENT_SECRET;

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

/** 네이버 뉴스 검색 (최신순) */
export async function searchNews(query: string, display = 20): Promise<NewsItem[]> {
  const qs = new URLSearchParams({ query, display: String(display), sort: "date" });
  const r = await fetch(`https://openapi.naver.com/v1/search/news.json?${qs}`, {
    headers: { "X-Naver-Client-Id": process.env.NAVER_CLIENT_ID ?? "", "X-Naver-Client-Secret": process.env.NAVER_CLIENT_SECRET ?? "" },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`naver news ${r.status}`);
  const b = (await r.json()) as { items?: Parameters<typeof newsFromNaver>[0][] };
  return (b.items ?? []).map((it) => newsFromNaver(it, query)).filter((x): x is NewsItem => !!x);
}
