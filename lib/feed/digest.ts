// '오늘 한 줄' + 같은 얘기끼리 묶은 뉴스 (서버 전용, AI 한 번). 예약 작업이 새 뉴스·새 요약이 생겼을 때만 다시 만듦 — lib/feed/run.ts
// 말투는 가족끼리 (공개 배포 때 바꾸기로 함 — 메모 feed-public-tone)
import { generateCalls } from "@/lib/report/llm";
import { toHaeyo } from "./summarize";
import type { FeedDigest, FeedItem, NewsItem } from "./types";

const SYSTEM = `너는 오늘 한국 증시 뉴스 제목과 주식 유튜브 영상 요약을 읽고 정리하는 도우미야. 아버지와 아들이 보는 가족용 대시보드에 쓰여.
- headline: 오늘 시장 분위기를 2문장 이내 해요체로 (지수 흐름과 가장 큰 이슈). 주어진 내용에 없는 숫자·사실은 지어내지 마.
- topics: 뉴스 제목을 같은 이야기끼리 묶어. 기사가 많은 묶음부터 최대 6개.
  title: 그 이야기를 짧게 (25자 이내, 사실만). news: 그 묶음에 들어가는 뉴스 번호들.
  한 기사는 한 묶음에만 넣어. 증시와 상관없는 기사는 빼도 돼.
반드시 save_digest 를 불러.`;

const DECL = {
  name: "save_digest",
  description: "오늘 한 줄과 뉴스 묶음을 저장한다",
  parameters: {
    type: "OBJECT",
    properties: {
      headline: { type: "STRING", description: "오늘 시장 분위기 2문장 이내 (해요체)" },
      topics: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING", description: "묶음 제목 (25자 이내)" },
            news: { type: "ARRAY", items: { type: "INTEGER" }, description: "뉴스 번호들" },
          },
          required: ["title", "news"],
        },
      },
    },
    required: ["headline", "topics"],
  },
};

const DAY = 24 * 3600_000;

/** 만들 재료: 최근 하루 뉴스(없으면 최근 30개)·최근 하루 영상 요약 */
export function digestInput(news: NewsItem[], videos: (FeedItem & { source: string })[], now: number) {
  const fresh = news.filter((n) => n.publishedAt > now - DAY);
  const ns = (fresh.length >= 5 ? fresh : news).slice().sort((a, b) => b.publishedAt - a.publishedAt).slice(0, fresh.length >= 5 ? 60 : 30);
  const vs = videos.filter((v) => v.status === "done" && v.summary && v.publishedAt > now - DAY).sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 20);
  const basis = Math.max(0, ...ns.map((n) => n.publishedAt), ...vs.map((v) => v.summarizedAt ?? v.publishedAt));
  return { news: ns, videos: vs, basis };
}

/** AI 답 → 묶음 (번호는 1부터, 없는 번호·겹치는 기사는 버림, 기사 없는 묶음은 뺌) */
export function parseDigest(args: unknown, news: NewsItem[]): Pick<FeedDigest, "headline" | "topics"> | null {
  const a = (args ?? {}) as { headline?: unknown; topics?: unknown };
  const headline = typeof a.headline === "string" ? toHaeyo(a.headline.trim()).slice(0, 220) : "";
  if (!headline) return null;
  const used = new Set<string>();
  const topics: FeedDigest["topics"] = [];
  for (const t of Array.isArray(a.topics) ? a.topics : []) {
    const x = t as { title?: unknown; news?: unknown };
    const title = typeof x.title === "string" ? x.title.trim().slice(0, 40) : "";
    if (!title) continue;
    const ids: string[] = [];
    for (const k of Array.isArray(x.news) ? x.news : []) {
      const n = news[Number(k) - 1];
      if (!n || used.has(n.id)) continue;
      used.add(n.id);
      ids.push(n.id);
    }
    if (ids.length) topics.push({ title, ids });
    if (topics.length >= 6) break;
  }
  return { headline, topics: topics.sort((x, y) => y.ids.length - x.ids.length) };
}

export async function makeDigest(input: ReturnType<typeof digestInput>): Promise<FeedDigest | null> {
  if (!input.news.length) return null;
  const prompt = [
    "[뉴스]",
    ...input.news.map((n, i) => `${i + 1}. ${n.title} (${n.press})`),
    "",
    "[영상 요약]",
    ...(input.videos.length ? input.videos.map((v) => `- ${v.source}: ${v.short ?? v.title} — ${v.summary}`) : ["(없음)"]),
  ].join("\n");
  const res = await generateCalls(SYSTEM, prompt, [DECL], undefined, undefined, { lightFirst: true, idleMs: 12_000, hardMs: 20_000 });
  const call = res.calls.find((c) => c.name === "save_digest");
  const d = parseDigest(call?.args, input.news);
  return d ? { at: Date.now(), basis: input.basis, ...d } : null;
}
