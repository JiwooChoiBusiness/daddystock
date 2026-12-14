import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { loadItems, loadNews, loadRequests, loadSources, loadStats, newFeedId, saveRequests, saveSources } from "@/lib/feed/store";
import { latestVideos, newsConfigured, resolveChannel, youtubeConfigured } from "@/lib/feed/fetchers";
import type { FeedSource } from "@/lib/feed/types";
import { summarizeItem } from "@/lib/feed/summarize";
import { latestRows } from "@/lib/lab/data";

export const maxDuration = 60;

// 관리자 '요청' 탭: GET 요청 목록 + 인플루언서 목록(영상·요약 현황) + 키 상태
// POST {action:"request", id, status:"added"|"held"|"pending", addAs?:{name, query?, channelId?, desc?}}  요청 처리 (추가면 목록에 넣음)
// POST {action:"source", id?, name?, query?, channelId?, desc?, active?, isDefault?}  사람 추가(id 없음)·고치기 (채널 id를 바꾸면 업로드 목록을 다시 찾음)
// POST {action:"try", title, desc?, source?}  요약 미리보기 — 저장 안 함 (AI 한 번 부름)
// POST {action:"preview", query? | channelId?}  채널 미리보기 — 최근 영상 제목 (저장 안 함, 유튜브 검색 100단위)
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "Cache-Control": "no-store" } });
const str = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined);
const CHANNEL = /^UC[\w-]{22}$/;

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return json({ error: { code: "FORBIDDEN" } }, 403);
  const [requests, sources, stats, news] = await Promise.all([loadRequests(), loadSources(), loadStats(), loadNews()]);
  const rows = await Promise.all(
    sources.map(async (s) => {
      const items = await loadItems(s.id);
      return {
        ...s,
        videos: items.length,
        pending: items.filter((i) => i.status === "pending").length,
        failed: items.filter((i) => i.status === "failed").length,
        mentions: items.reduce((n, i) => n + (i.mentions?.filter((m) => m.code).length ?? 0), 0),
        lastVideo: items[0]?.publishedAt ?? null,
        stats: stats[s.id] ?? null,
      };
    }),
  );
  return json({ configured: { youtube: youtubeConfigured(), news: newsConfigured() }, requests, sources: rows, news: { count: news.length, last: news[0]?.publishedAt ?? null } });
}

function addSource(sources: FeedSource[], b: { name?: string; query?: string; channelId?: string; desc?: string }): FeedSource | string {
  if (!b.name) return "이름이 없어요";
  if (b.channelId && !CHANNEL.test(b.channelId)) return "채널 id는 UC로 시작하는 24자예요";
  if (sources.some((s) => s.name === b.name)) return "이미 있는 이름이에요";
  return {
    id: newFeedId("s"),
    name: b.name,
    query: b.query ?? b.name,
    ...(b.channelId ? { channelId: b.channelId } : {}),
    desc: b.desc ?? "",
    isDefault: false,
    active: true,
    order: Math.max(0, ...sources.map((s) => s.order)) + 1,
    addedAt: Date.now(),
  };
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin(req))) return json({ error: { code: "FORBIDDEN" } }, 403);
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const sources = await loadSources();

  if (b.action === "request") {
    const all = await loadRequests();
    const r = all.find((x) => x.id === b.id);
    if (!r) return json({ error: { code: "NOT_FOUND", message: "그 요청이 없어요" } }, 404);
    const status = b.status === "added" || b.status === "held" || b.status === "pending" ? b.status : null;
    if (!status) return json({ error: { code: "BAD_REQUEST", message: "상태가 이상해요" } }, 400);
    let added: FeedSource | null = null;
    if (status === "added" && b.addAs) {
      const x = b.addAs as Record<string, unknown>;
      const s = addSource(sources, { name: str(x.name, 40) ?? r.name, query: str(x.query, 60), channelId: str(x.channelId, 30), desc: str(x.desc, 40) ?? r.memo?.slice(0, 40) });
      if (typeof s === "string") return json({ error: { code: "BAD_REQUEST", message: s } }, 400);
      added = s;
      await saveSources([...sources, s]);
    }
    Object.assign(r, { status, doneAt: status === "pending" ? undefined : Date.now() });
    await saveRequests(all);
    return json({ ok: true, request: r, added });
  }

  if (b.action === "source") {
    const fields = { name: str(b.name, 40), query: str(b.query, 60), channelId: str(b.channelId, 30), desc: str(b.desc, 40) };
    if (!b.id) {
      const s = addSource(sources, fields);
      if (typeof s === "string") return json({ error: { code: "BAD_REQUEST", message: s } }, 400);
      await saveSources([...sources, s]);
      return json({ ok: true, source: s });
    }
    const s = sources.find((x) => x.id === b.id);
    if (!s) return json({ error: { code: "NOT_FOUND", message: "그 사람이 없어요" } }, 404);
    if (fields.channelId && !CHANNEL.test(fields.channelId)) return json({ error: { code: "BAD_REQUEST", message: "채널 id는 UC로 시작하는 24자예요" } }, 400);
    if (fields.name) s.name = fields.name;
    if (fields.desc != null) s.desc = fields.desc;
    if (fields.query) s.query = fields.query;
    if (fields.channelId && fields.channelId !== s.channelId) {
      s.channelId = fields.channelId;
      delete s.uploads; // 다음 수집 때 업로드 목록을 다시 찾음
      delete s.channelTitle;
    }
    if (typeof b.active === "boolean") s.active = b.active;
    if (typeof b.isDefault === "boolean") s.isDefault = b.isDefault;
    await saveSources(sources);
    return json({ ok: true, source: s });
  }
  if (b.action === "preview") {
    const query = str(b.query, 60);
    const channelId = str(b.channelId, 30);
    if (!query && !channelId) return json({ error: { code: "BAD_REQUEST", message: "검색어나 채널 id가 없어요" } }, 400);
    if (channelId && !CHANNEL.test(channelId)) return json({ error: { code: "BAD_REQUEST", message: "채널 id는 UC로 시작하는 24자예요" } }, 400);
    if (!youtubeConfigured()) return json({ error: { code: "NO_KEY", message: "유튜브 키가 없어요" } }, 400);
    const probe = { id: "preview", name: query ?? channelId!, query: query ?? "", ...(channelId ? { channelId } : {}), desc: "", isDefault: false, active: true, order: 0, addedAt: 0 };
    const ch = await resolveChannel(probe).catch(() => null);
    if (!ch?.uploads) return json({ error: { code: "NOT_FOUND", message: "채널을 못 찾았어요" } }, 404);
    const videos = await latestVideos({ ...probe, ...ch }, 15).catch(() => []);
    return json({ ok: true, ...ch, videos: videos.map((v) => ({ title: v.title, publishedAt: v.publishedAt })) });
  }
  if (b.action === "try") {
    const title = str(b.title, 200);
    if (!title) return json({ error: { code: "BAD_REQUEST", message: "제목이 없어요" } }, 400);
    const item = { id: "try", sourceId: "try", url: "", title, desc: str(b.desc, 1500) ?? "", publishedAt: Date.now(), status: "pending" as const };
    const started = Date.now();
    try {
      const r = await summarizeItem(item, str(b.source, 40) ?? "", await latestRows());
      return json({ ok: true, ...r, ms: Date.now() - started });
    } catch (e) {
      return json({ error: { code: "AI_FAILED", message: e instanceof Error ? e.message : String(e) } }, 502);
    }
  }
  return json({ error: { code: "BAD_REQUEST", message: "action이 없어요" } }, 400);
}
