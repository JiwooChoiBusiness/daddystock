// 영상 요약·언급 종목 뽑기 (Gemini — 리포트용 키 체인 사용). 제목·설명만 보고, 없는 내용은 지어내지 않게.
// 말투는 가족끼리 (공개 배포 때 바꾸기로 함 — 메모 feed-public-tone)
import { generateCalls } from "@/lib/report/llm";
import { isIndividualStock } from "@/lib/krx/movers";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { matchStock } from "./parse";
import type { FeedItem, Mention } from "./types";

// 2026-12-15: 좋게/안 좋게 판단 뺌, 짧은 제목 추가, 시황 설명 중 지나가며 나온 종목은 뺌 (삼성전자가 거의 모든 영상에 잡히던 것)
const SYSTEM = `너는 한국 주식 유튜브 영상의 제목과 설명만 읽고 정리하는 도우미야. 아버지와 아들이 보는 가족용 대시보드에 쓰여.
- short: 영상 핵심을 담은 짧은 제목 (25자 이내). 낚시 문구·감탄·이모지·출연자 이름·방송 회차·[머리말]은 빼고 사실만. 예: "외국인 삼성전자 1조 매도, 선물은 매수"
- summary: 이 영상에서 말하는 핵심을 1~2문장 해요체로 ("~라고 봐요", "~를 짚어요"). 제목·설명에 없는 내용은 지어내지 마.
- mentions: 영상이 실제로 다루는 한국 상장 개별 종목만 (회사 이름 그대로, 최대 5개). 그 종목의 실적·전망·주가·이슈를 이야기할 때만 넣어.
  시황을 설명하다 예로만 지나간 종목(예: "삼성전자 등 대형주가 내렸다")은 빼. 지수·ETF·해외 종목·업종 이름도 빼.
  해시태그(#삼성전자)나 종목 이름 나열에만 있고 그 종목에 대해 무슨 말을 했는지 제목·설명에 없으면 빼.
  reason: 그 종목에 대해 무슨 이야기를 했는지 짧은 구절로 (20자 이내, 예: "HBM 공급 계약 기대", "임상 결과 발표 앞둠"). "종목 상담", "언급", "분석"처럼 내용 없는 말은 쓰지 마.
- 종목 이야기가 없는 영상(경제 일반·부동산·생활 등)은 mentions를 비워.
반드시 save_summary 를 불러.`;

const DECL = {
  name: "save_summary",
  description: "영상 요약과 언급 종목을 저장한다",
  parameters: {
    type: "OBJECT",
    properties: {
      short: { type: "STRING", description: "짧은 제목 (25자 이내, 사실만)" },
      summary: { type: "STRING", description: "핵심 1~2문장 (해요체)" },
      mentions: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING", description: "종목(회사) 이름" },
            reason: { type: "STRING", description: "그 종목에 대해 무슨 얘기를 했는지 (20자 이내)" },
          },
          required: ["name"],
        },
      },
    },
    required: ["short", "summary"],
  },
};

/** 가벼운 모델이 가끔 쓰는 합쇼체를 해요체로 ('짚어봅니다' → '짚어봐요') */
export const toHaeyo = (s: string) =>
  s.replace(/봅니다/g, "봐요").replace(/합니다/g, "해요").replace(/됩니다/g, "돼요").replace(/있습니다/g, "있어요").replace(/없습니다/g, "없어요").replace(/줍니다/g, "줘요");

/** 내용 없는 이유 — 가벼운 모델이 프롬프트를 안 따를 때가 있어 코드로도 거름 (2026-12-15 '[친절한 종목상담] 솔트룩스 …' → 5종목 모두 '종목 상담 진행',
 *  해시태그 '#하이닉스' → '이번 주 주목할 종목으로 언급'). 이유가 없거나 이런 말뿐이면 그 종목은 뺌 */
const EMPTY_REASON = /종목\s*상담|상담\s*진행|해시태그|(으로|로)\s*언급$|^(언급|언급만|분석|소개|종목 분석|종목 소개)$/;
export const meaningfulReason = (r: string | undefined) => !!r && r.trim().length >= 4 && !EMPTY_REASON.test(r.trim());

/** 영상 하나 요약 → 종목 이름은 우리 종목 코드로 (못 찾으면 코드 없이 남김 — 화면엔 이름만) */
export async function summarizeItem(item: FeedItem, sourceName: string, rows: KrxDailyRow[]): Promise<{ summary: string; short?: string; mentions: Mention[] }> {
  const prompt = `[채널] ${sourceName}\n[제목] ${item.title}\n[설명]\n${item.desc.slice(0, 1500) || "(없음)"}`;
  // 가벼운 모델부터, 오래 기다리지 않게 (제목·설명 요약이라 가벼운 모델로 충분 — 2026-12-14 첫 수집에서 한 개 10~20초)
  const res = await generateCalls(SYSTEM, prompt, [DECL], undefined, undefined, { lightFirst: true, idleMs: 10_000, hardMs: 18_000 });
  const call = res.calls.find((c) => c.name === "save_summary");
  const a = (call?.args ?? {}) as { summary?: unknown; short?: unknown; mentions?: unknown };
  const summary = toHaeyo(typeof a.summary === "string" && a.summary.trim() ? a.summary.trim().slice(0, 300) : res.text.slice(0, 300));
  const seen = new Set<string>();
  const mentions: Mention[] = [];
  for (const m of Array.isArray(a.mentions) ? a.mentions : []) {
    const x = m as { name?: unknown; reason?: unknown };
    if (typeof x.name !== "string" || !x.name.trim()) continue;
    if (!meaningfulReason(typeof x.reason === "string" ? x.reason : undefined)) continue;
    const hit = matchStock(rows, x.name, isIndividualStock);
    const key = hit?.code ?? x.name;
    if (seen.has(key)) continue;
    seen.add(key);
    mentions.push({ name: hit?.name ?? x.name.trim().slice(0, 30), ...(hit ? { code: hit.code, market: hit.market } : {}), ...(typeof x.reason === "string" && x.reason.trim() ? { reason: x.reason.trim().slice(0, 40) } : {}) });
    if (mentions.length >= 5) break;
  }
  const short = typeof a.short === "string" ? a.short.trim().replace(/^["'“”]+|["'“”]+$/g, "").slice(0, 40) : "";
  return { summary, ...(short ? { short } : {}), mentions };
}
