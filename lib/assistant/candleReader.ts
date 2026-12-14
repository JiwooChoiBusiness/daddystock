// 차트 캡처에서 봉 읽기 (Gemini 사진 읽기 — 리포트용 키 체인). 2026-12-14 아버지 요청 '차트 사진 → 오늘 같은 모양 종목'.
// 기준 화면: 나무증권 일봉 차트 (흰 바탕, 빨강 양봉·파랑 음봉 꽉 찬 몸통, 5·20·60·120일선 초록·빨강·보라·주황, 아래 거래량 칸, 오른쪽 가격 눈금,
// 최고·최저 표시 글자, 현재가 상자, AI 아이콘). 다른 앱·어두운 화면도 같은 규칙으로 읽게.
import { generateCalls } from "@/lib/report/llm";
import { fixBar, type Color, type PatternBar } from "./candleMatch";

export interface CandleImage {
  mime: string;
  data: string; // base64
}
export interface CandleRead {
  ok: boolean;
  total: number; // 사진 속 봉 수 (대략)
  candles: PatternBar[]; // 오래된 → 최근, 0~100
  rangePct: number | null; // 가격 눈금으로 짐작한 그 구간 최저 → 최고 % (모르면 null)
  stockName?: string;
  lastDate?: string;
  note?: string;
  ms: number;
}

export const DEFAULT_COUNT = 10;
export const MAX_COUNT = 20;

/** 질문에서 봉 개수: "마지막 7개", "최근 5일", "오른쪽 6개", "7개 봉", "봉 7개", "7봉" ('20일선'·'5일 동안'은 아님) */
export function wantedCount(text: string): number | null {
  const m = text.match(/(?:마지막|최근|오른쪽)\s*(\d{1,2})\s*(?:개|봉|거래일|일)(?!\s*선)/) ?? text.match(/(?:봉|캔들)\s*(\d{1,2})\s*개/) ?? text.match(/(\d{1,2})\s*(?:개\s*봉|개\s*캔들|봉)/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n >= 2 && n <= MAX_COUNT ? n : null;
}

const SYSTEM = `너는 한국 주식 앱(나무증권 등)의 '일봉 차트' 캡처에서 봉(캔들)을 읽는 도우미야. 반드시 save_candles 를 불러.

[무엇을 읽나]
- 위쪽의 큰 '가격 차트' 칸의 봉만 읽어. 아래쪽 '거래량' 칸(바닥에서 위로 솟은 막대들)과 보조지표 칸은 봉이 아니야.
- 이동평균선(봉 위를 지나가는 가는 곡선 — 초록·빨강·보라·주황 등), 가격 눈금 숫자, 날짜, 최고·최저 표시 글자(예: "→ 380,000(-33.82%, 06/19)"), 현재가 상자, 동그란 아이콘은 무시해.
- 봉 하나 = 굵은 직사각형 몸통 + 위아래로 가는 세로 꼬리. 국내 앱은 빨강 = 양봉, 파랑 = 음봉. 몸통이 거의 가로선처럼 얇으면 도지("도").
- 흰 바탕·검은 바탕 모두 같은 규칙. 초록·빨강 차트(해외식)라고 확실할 때만 초록 = 양봉, 빨강 = 음봉으로 읽어.

[어떻게 적나]
- 가장 오른쪽 봉이 가장 최근이야. 오른쪽 끝에서부터 요청한 개수만큼 골라, 오래된 것 → 최근 순으로 candles 에 적어. 봉을 건너뛰거나 두 번 세지 마.
- 각 봉의 open·high·low·close 를 '가격 차트 칸 안의 높이' 0~100 으로 (칸 맨 아래 = 0, 맨 위 = 100).
  양봉: 몸통 아래 끝 = open, 위 끝 = close. 음봉: 몸통 위 끝 = open, 아래 끝 = close. high = 윗꼬리 끝(꼬리 없으면 몸통 위 끝), low = 아랫꼬리 끝.
- 봉들끼리의 높이 관계(어느 봉이 더 위에 있는지, 몸통·꼬리 길이 비율)를 가장 정확하게. 바로 옆 봉과 비교하며 적어.
- total: 가격 칸에 보이는 봉 전체 개수 (대략).
- 오른쪽 가격 눈금이 보이면 panelTop·panelBottom 에 칸 맨 위(100)·맨 아래(0) 높이에 해당하는 가격을 눈금 두 개 이상으로 비례해 짐작해 적어. 모르면 비워.
- 종목 이름·마지막 봉 날짜가 보이면 stockName·lastDate 에.
- 봉 차트가 아니거나 봉이 2개도 안 보이면 ok=false, note 에 이유.`;

const NUM = { type: "NUMBER" };
const DECL = {
  name: "save_candles",
  description: "차트 사진에서 읽은 봉을 저장한다",
  parameters: {
    type: "OBJECT",
    properties: {
      ok: { type: "BOOLEAN", description: "봉 차트를 읽었으면 true" },
      total: { type: "INTEGER", description: "가격 칸에 보이는 봉 전체 개수 (대략)" },
      candles: {
        type: "ARRAY",
        description: "오른쪽 끝에서 요청한 개수, 오래된 → 최근",
        items: {
          type: "OBJECT",
          properties: {
            color: { type: "STRING", enum: ["양", "음", "도"], description: "빨강 양, 파랑 음, 몸통 거의 없음 도" },
            open: NUM,
            high: NUM,
            low: NUM,
            close: NUM,
          },
          required: ["color", "open", "high", "low", "close"],
        },
      },
      panelTop: { type: "NUMBER", description: "가격 칸 맨 위(100)에 해당하는 가격 (눈금으로 짐작, 모르면 비움)" },
      panelBottom: { type: "NUMBER", description: "가격 칸 맨 아래(0)에 해당하는 가격" },
      stockName: { type: "STRING" },
      lastDate: { type: "STRING", description: "마지막 봉 날짜 (보이면, 예: 07/24)" },
      note: { type: "STRING", description: "읽기 어려웠던 점·ok=false 이유" },
    },
    required: ["ok", "candles"],
  },
};

/** AI가 준 봉을 정리: 색과 몸통 방향이 어긋나면 색을 믿고 시가·종가를 바꿈 (색 읽기가 높이 읽기보다 정확해서) */
export function cleanCandles(raw: unknown): PatternBar[] {
  if (!Array.isArray(raw)) return [];
  const out: PatternBar[] = [];
  for (const x of raw) {
    const r = x as { color?: unknown; open?: unknown; high?: unknown; low?: unknown; close?: unknown };
    const color: Color | null = r.color === "양" || r.color === "음" || r.color === "도" ? r.color : null;
    const nums = [r.open, r.high, r.low, r.close].map(Number);
    if (!color || !nums.every(Number.isFinite)) continue;
    const [o0, h, l, c0] = nums;
    const flip = (color === "양" && c0 < o0) || (color === "음" && c0 > o0);
    out.push(fixBar({ color, o: flip ? c0 : o0, h, l, c: flip ? o0 : c0 }));
  }
  return out.slice(-MAX_COUNT);
}

/** 가격 눈금으로 구간 변동 폭(%) — 말이 안 되는 값이면 null */
export function rangeFromAxis(candles: PatternBar[], top: unknown, bottom: unknown): number | null {
  const t = Number(top), b = Number(bottom);
  if (!candles.length || !(t > b) || !(b > 0)) return null;
  const price = (y: number) => b + ((t - b) * y) / 100;
  const hi = price(Math.max(...candles.map((x) => x.h)));
  const lo = price(Math.min(...candles.map((x) => x.l)));
  const pct = (hi / lo - 1) * 100;
  return pct >= 0.3 && pct <= 400 ? Math.round(pct * 10) / 10 : null;
}

export async function readCandles(image: CandleImage, count = DEFAULT_COUNT): Promise<CandleRead> {
  const t0 = Date.now();
  const n = Math.min(MAX_COUNT, Math.max(2, Math.round(count)));
  const res = await generateCalls(SYSTEM, `오른쪽 끝에서 ${n}개 봉을 읽어줘 (사진 속 봉이 그보다 적으면 있는 만큼).`, [DECL], undefined, undefined, { image, idleMs: 25_000, hardMs: 40_000 });
  const a = (res.calls.find((c) => c.name === "save_candles")?.args ?? {}) as Record<string, unknown>;
  const candles = cleanCandles(a.candles).slice(-n);
  const ok = a.ok !== false && candles.length >= 2;
  return {
    ok,
    total: Math.max(candles.length, Math.round(Number(a.total) || 0)),
    candles: ok ? candles : [],
    rangePct: ok ? rangeFromAxis(candles, a.panelTop, a.panelBottom) : null,
    stockName: typeof a.stockName === "string" && a.stockName.trim() ? a.stockName.trim().slice(0, 30) : undefined,
    lastDate: typeof a.lastDate === "string" && a.lastDate.trim() ? a.lastDate.trim().slice(0, 12) : undefined,
    note: typeof a.note === "string" && a.note.trim() ? a.note.trim().slice(0, 200) : undefined,
    ms: Date.now() - t0,
  };
}
