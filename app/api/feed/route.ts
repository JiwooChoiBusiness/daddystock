import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { loadItems, loadNews, loadPrefs, loadSources, loadStats, savePrefs } from "@/lib/feed/store";
import { newsConfigured, youtubeConfigured } from "@/lib/feed/fetchers";
import { HOME_DEFAULT_COUNT } from "@/lib/feed/types";
import { homeRows } from "@/lib/feed/view";

// '인플루언서·소식' (/feed): GET 내가 고른 사람(안 골랐으면 기본 목록 앞 몇 명)의 최근 영상 요약·언급 종목·맞았는지 + 시장 소식
// GET ?view=home  홈 '최근 언급' 3줄만 (lib/feed/view.ts homeRows)
// PUT {follow: [사람 id…]} 볼 사람·순서 정하기
const PER_SOURCE = 6;

export async function GET(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const [sources, prefs] = await Promise.all([loadSources(), loadPrefs(a.id)]);
  const active = sources.filter((s) => s.active);
  const ids = new Set(active.map((s) => s.id));
  const follow = prefs ? prefs.follow.filter((id) => ids.has(id)) : active.filter((s) => s.isDefault).slice(0, HOME_DEFAULT_COUNT).map((s) => s.id);
  const configured = { youtube: youtubeConfigured(), news: newsConfigured() };
  if (req.nextUrl.searchParams.get("view") === "home") {
    const people = await Promise.all(follow.map(async (id) => ({ name: active.find((x) => x.id === id)!.name, items: (await loadItems(id)).filter((i) => i.status === "done") })));
    return NextResponse.json({ configured, admin: a.role === "admin", rows: homeRows(people) }, { headers: NO_STORE });
  }
  const [stats, news] = await Promise.all([loadStats(), loadNews()]);
  const people = await Promise.all(
    follow.map(async (id) => {
      const s = active.find((x) => x.id === id)!;
      const items = (await loadItems(id)).filter((i) => i.status !== "failed").slice(0, PER_SOURCE);
      return { id, name: s.name, desc: s.desc, channelId: s.channelId ?? null, stats: stats[id] ?? null, items: items.map((i) => ({ id: i.id, sourceId: i.sourceId, url: i.url, title: i.title, publishedAt: i.publishedAt, status: i.status, summary: i.summary, mentions: i.mentions })) };
    }),
  );
  return NextResponse.json(
    {
      configured,
      admin: a.role === "admin", // 아직 모은 게 없으면 관리자에게만 '준비 중' 화면을 보임
      all: active.map((s) => ({ id: s.id, name: s.name, desc: s.desc })),
      follow,
      people,
      news: news.slice(0, 15).map((n) => ({ id: n.id, title: n.title, url: n.url, press: n.press.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, ""), publishedAt: n.publishedAt })),
    },
    { headers: NO_STORE },
  );
}

export async function PUT(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as { follow?: unknown };
  if (!Array.isArray(b.follow)) return NextResponse.json({ error: { code: "BAD_REQUEST", message: "목록이 없어요" } }, { status: 400, headers: NO_STORE });
  const ids = new Set((await loadSources()).filter((s) => s.active).map((s) => s.id));
  const follow = [...new Set(b.follow.filter((x): x is string => typeof x === "string" && ids.has(x)))];
  await savePrefs(a.id, follow);
  return NextResponse.json({ ok: true, follow }, { headers: NO_STORE });
}
