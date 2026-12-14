// 영상 요약·언급 종목 뽑기 (Gemini — 리포트용 키 체인 사용). 제목·설명만 보고, 없는 내용은 지어내지 않게.
// 말투는 가족끼리 (공개 배포 때 바꾸기로 함 — 메모 feed-public-tone)
import { generateCalls } from "@/lib/report/llm";
import { isIndividualStock } from "@/lib/krx/movers";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { matchStock } from "./parse";
import type { FeedItem, Mention, Stance } from "./types";

const SYSTEM = `너는 한국 주식 유튜브 영상의 제목과 설명만 읽고 정리하는 도우미야. 아버지와 아들이 보는 가족용 대시보드에 쓰여.
- summary: 이 영상에서 말하는 핵심을 1~2문장 해요체로 ("~라고 봐요", "~를 짚어요"). 제목·설명에 없는 내용은 지어내지 마.
- mentions: 영상에서 다룬 한국 상장 개별 종목만 (회사 이름 그대로, 최대 6개). 지수·ETF·해외 종목·업종 이름은 빼.
  stance: 그 종목을 좋게 보면 pos, 나쁘게 보면 neg, 소개·뉴스 정리처럼 판단이 없거나 애매하면 neu. 확실하지 않으면 neu.
  reason: 그렇게 본 이유를 짧은 구절로 (예: "실적 개선 기대", "고평가 우려").
- 종목 이야기가 없는 영상(경제 일반·생활 등)은 mentions를 비워.
반드시 save_summary 를 불러.`;

const DECL = {
  name: "save_summary",
  description: "영상 요약과 언급 종목을 저장한다",
  parameters: {
    type: "OBJECT",
    properties: {
      summary: { type: "STRING", description: "핵심 1~2문장 (해요체)" },
      mentions: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING", description: "종목(회사) 이름" },
            stance: { type: "STRING", enum: ["pos", "neg", "neu"], description: "좋게 봄 pos, 나쁘게 봄 neg, 판단 없음 neu" },
            reason: { type: "STRING", description: "이유 짧게" },
          },
          required: ["name", "stance"],
        },
      },
    },
    required: ["summary"],
  },
};

/** 가벼운 모델이 가끔 쓰는 합쇼체를 해요체로 ('짚어봅니다' → '짚어봐요') */
export const toHaeyo = (s: string) =>
  s.replace(/봅니다/g, "봐요").replace(/합니다/g, "해요").replace(/됩니다/g, "돼요").replace(/있습니다/g, "있어요").replace(/없습니다/g, "없어요").replace(/줍니다/g, "줘요");

/** 영상 하나 요약 → 종목 이름은 우리 종목 코드로 (못 찾으면 코드 없이 남김 — 화면엔 이름만) */
export async function summarizeItem(item: FeedItem, sourceName: string, rows: KrxDailyRow[]): Promise<{ summary: string; mentions: Mention[] }> {
  const prompt = `[채널] ${sourceName}\n[제목] ${item.title}\n[설명]\n${item.desc.slice(0, 1500) || "(없음)"}`;
  // 가벼운 모델부터, 오래 기다리지 않게 (제목·설명 요약이라 가벼운 모델로 충분 — 2026-12-14 첫 수집에서 한 개 10~20초)
  const res = await generateCalls(SYSTEM, prompt, [DECL], undefined, undefined, { lightFirst: true, idleMs: 10_000, hardMs: 18_000 });
  const call = res.calls.find((c) => c.name === "save_summary");
  const a = (call?.args ?? {}) as { summary?: unknown; mentions?: unknown };
  const summary = toHaeyo(typeof a.summary === "string" && a.summary.trim() ? a.summary.trim().slice(0, 300) : res.text.slice(0, 300));
  const seen = new Set<string>();
  const mentions: Mention[] = [];
  for (const m of Array.isArray(a.mentions) ? a.mentions : []) {
    const x = m as { name?: unknown; stance?: unknown; reason?: unknown };
    if (typeof x.name !== "string" || !x.name.trim()) continue;
    const stance: Stance = x.stance === "pos" || x.stance === "neg" ? x.stance : "neu";
    const hit = matchStock(rows, x.name, isIndividualStock);
    const key = hit?.code ?? x.name;
    if (seen.has(key)) continue;
    seen.add(key);
    mentions.push({ name: hit?.name ?? x.name.trim().slice(0, 30), ...(hit ? { code: hit.code, market: hit.market } : {}), stance, ...(typeof x.reason === "string" && x.reason.trim() ? { reason: x.reason.trim().slice(0, 40) } : {}) });
    if (mentions.length >= 6) break;
  }
  return { summary, mentions };
}
