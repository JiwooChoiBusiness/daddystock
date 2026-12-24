import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { loadDigest, loadItems, loadNews, loadPrefs, loadSources, loadStats, savePrefs } from "@/lib/feed/store";
import { newsConfigured, youtubeConfigured } from "@/lib/feed/fetchers";
import { DEFAULT_SOURCES, type FeedItem } from "@/lib/feed/types";
import { isGuestId } from "@/lib/auth/guest";
import { bigCaps, recentVideos, stockBoard, teaserStocks, type Channel } from "@/lib/feed/view";
import { loadSnapshot } from "@/lib/krx/snapshot";
import { isIndividualStock } from "@/lib/krx/movers";

// '인플루언서·소식' (/feed, 2026-12-15 종목 중심): GET 오늘 한 줄 · 많이 나온 종목(채널 수 순, 대형주는 따로) · 같은 얘기끼리 묶은 뉴스 · 최근 영상 · 채널 성적
// GET ?view=home  홈 '많이 얘기한 종목' 3줄만
// 3분 체험 게스트(guest: true): 공개용 규칙(2026-12-14) — 언급 10번 이상인 채널 성적만, 화면에 'AI 요약'·'과거 결과' 안내
// PUT {follow: [채널 id…]} 볼 채널·순서 정하기 (그 뒤 새로 들어온 기본 채널은 저절로 보임)
const H = 3600_000;
const LEGACY_SEEN = DEFAULT_SOURCES.map((s) => s.id); // 'seen' 없이 저장된 예전 설정 = 처음 10개 채널을 본 것

const itemView = (i: FeedItem) => ({ id: i.id, sourceId: i.sourceId, url: i.url, title: i.title, short: i.short, publishedAt: i.publishedAt, status: i.status, summary: i.summary, mentions: i.mentions });

export async function GET(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const now = Date.now();
  const [sources, prefs, snap] = await Promise.all([loadSources(), loadPrefs(a.id), loadSnapshot().catch(() => null)]);
  const active = sources.filter((s) => s.active);
  const ids = new Set(active.map((s) => s.id));
  const seen = prefs?.seen ?? LEGACY_SEEN;
  const follow = prefs
    ? [...prefs.follow.filter((id) => ids.has(id)), ...active.filter((s) => s.isDefault && !seen.includes(s.id) && !prefs.follow.includes(s.id)).map((s) => s.id)]
    : active.filter((s) => s.isDefault).map((s) => s.id);
  const configured = { youtube: youtubeConfigured(), news: newsConfigured() };

  // 채널마다 사흘 안 영상 (모자라면 최근 3개) — '많이 나온 종목'은 최근 하루(모자라면 사흘), 최근 영상은 이틀
  const chs: Channel[] = await Promise.all(
    follow.map(async (id) => {
      const all = await loadItems(id);
      const items = all.filter((i, k) => k < 3 || i.publishedAt >= now - 72 * H);
      return { id, name: active.find((x) => x.id === id)!.name, items: items.map(itemView) };
    }),
  );
  const rows = (snap?.rows ?? []).filter(isIndividualStock);
  const chg = new Map(rows.map((r) => [r.code, r.changePct]));
  const board = stockBoard(chs, now, bigCaps(rows));
  const stockOut = (s: (typeof board.stocks)[number]) => ({ code: s.code, name: s.name, market: s.market, channels: s.channels, big: s.big, chg: chg.get(s.code) ?? null, mentions: s.mentions });
  const basDd = snap?.basDd ?? null;

  if (req.nextUrl.searchParams.get("view") === "home") {
    return NextResponse.json({ configured, admin: a.role === "admin", basDd, hours: board.hours, stocks: teaserStocks(board.stocks).map(stockOut) }, { headers: NO_STORE });
  }

  const guest = isGuestId(a.id);
  const [stats, news, digest] = await Promise.all([loadStats(), loadNews(), loadDigest()]);
  const byId = new Map(news.map((n) => [n.id, n]));
  const newsOut = (n: (typeof news)[number]) => ({ id: n.id, title: n.title, url: n.url, press: n.press.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, ""), publishedAt: n.publishedAt });
  const topics = (digest?.topics ?? []).map((t) => ({ title: t.title, items: t.ids.map((id) => byId.get(id)).filter((n) => !!n).map(newsOut) })).filter((t) => t.items.length);
  const videos = recentVideos(chs, now).slice(0, 40);
  const lastItem = Math.max(0, ...chs.flatMap((c) => c.items.map((i) => i.publishedAt)));
  return NextResponse.json(
    {
      configured,
      guest,
      admin: a.role === "admin", // 아직 모은 게 없으면 관리자에게만 '준비 중' 화면을 보임
      all: active.map((s) => ({ id: s.id, name: s.name, desc: s.desc })),
      follow,
      updatedAt: Math.max(lastItem, news[0]?.publishedAt ?? 0, digest?.at ?? 0) || null,
      basDd,
      digest: digest ? { headline: digest.headline, at: digest.at } : null,
      board: { hours: board.hours, stocks: board.stocks.slice(0, 20).map(stockOut) },
      topics,
      news: topics.length ? [] : news.slice(0, 10).map(newsOut), // 묶음이 아직 없을 때만
      newsCount: news.filter((n) => n.publishedAt >= now - 24 * H).length,
      videos: videos.map((v) => ({ id: v.id, source: v.source, url: v.url, title: v.title, short: v.short, publishedAt: v.publishedAt, status: v.status, summary: v.summary, mentions: (v.mentions ?? []).map((m) => ({ name: m.name, code: m.code, market: m.market, reason: m.reason })) })),
      scores: follow
        .map((id) => ({ id, name: active.find((x) => x.id === id)!.name, s: stats[id] }))
        .filter((x) => x.s && x.s.n5 >= (guest ? 10 : 1))
        .map((x) => ({ id: x.id, name: x.name, n5: x.s.n5, up5: x.s.up5, avg5: x.s.avg5, idx5: x.s.idx5 })),
    },
    { headers: NO_STORE },
  );
}

export async function PUT(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as { follow?: unknown };
  if (!Array.isArray(b.follow)) return NextResponse.json({ error: { code: "BAD_REQUEST", message: "목록이 없어요" } }, { status: 400, headers: NO_STORE });
  const active = (await loadSources()).filter((s) => s.active).map((s) => s.id);
  const ids = new Set(active);
  const follow = [...new Set(b.follow.filter((x): x is string => typeof x === "string" && ids.has(x)))];
  await savePrefs(a.id, follow, active);
  return NextResponse.json({ ok: true, follow }, { headers: NO_STORE });
}
