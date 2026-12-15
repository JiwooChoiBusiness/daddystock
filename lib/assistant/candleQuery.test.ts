import { describe, expect, it, vi } from "vitest";
import { parseCandleQuery, refineCandleQuery } from "./candleQuery";
import { photoPayload, type ShrunkImage } from "./shrinkImage";
import { type PixelRead } from "./candlePixels";
import { parsePattern } from "./candleMatch";
import { ask } from "./gemini";
import * as reader from "./candleReader";
import * as tools from "./tools";

const pattern = "음:94,100,31,44 음:44,50,0,6 양:6,88,0,81";
const candles = parsePattern(pattern)!;
const photo: ShrunkImage = { thumb: "preview", data: "image-data", mime: "image/jpeg", pixels: { width: 1, height: 1, data: new Uint8Array(4) } };
const read: PixelRead = { ok: true, total: 12, candles, confidence: "high", confident: true };

describe("차트 사진과 함께 적은 조건", () => {
  it.each(["마지막 30개", "120봉", "0개만", "마지막 1개", "마지막 100봉"])("%s를 기본 10개나 일부 숫자로 읽지 않음", (text) => {
    expect(parseCandleQuery(text).error).toContain("2~20");
  });
  it("수급 기간과 명시한 마지막 봉 수를 구분", () => {
    expect(parseCandleQuery("최근 10거래일 중 외국인이 산 종목 마지막 5개").count).toBe(5);
    expect(parseCandleQuery("5개만").count).toBe(5);
    expect(parseCandleQuery("끝에서 7개").count).toBe(7);
    expect(parseCandleQuery("최근 20일선 위에 있는 종목").count).toBe(10);
    expect(parseCandleQuery("코스피와 코스닥 모두").filters).not.toHaveProperty("market");
    expect(parseCandleQuery("마지막 3개, 코스닥, 닮음 90% 이상, 오늘 거래대금 1,000억 이상, 색 1개까지, 상위 5종목")).toEqual({
      count: 3, filters: { market: "KOSDAQ", minSimilarity: 90, minTradeValueEok: 1000, allowMiss: 1, limit: 5 },
    });
  });
  it("가격·수급·거래량·이평선을 유사도와 따로 읽음", () => {
    expect(parseCandleQuery("이 차트와 85% 이상 비슷하면서 외국인이 3일 연속 매수하고 거래대금이 100억 이상이며 20일 이동평균선 위에 있는 코스닥 종목 찾아줘").filters).toEqual({
      market: "KOSDAQ", minSimilarity: 85, investor: "foreign", investorDays: 3, investorSide: "buy", minTradeValueEok: 100, aboveMa: 20,
    });
    expect(parseCandleQuery("오늘 상승, 거래량 2배, 색이 모두 같게").filters).toEqual({ todayChange: "up", volumeBasis: "volume", minVolRatio: 2, allowMiss: 0 });
    expect(parseCandleQuery("이 차트와 90% 이상 비슷하고 거래대금 100억 이상").filters).toEqual({ minSimilarity: 90, minTradeValueEok: 100 });
    expect(parseCandleQuery("유사도 105% 이상").error).toBeTruthy();
    expect(parseCandleQuery("거래대금 50억 이하").error).toBeTruthy();
    expect(parseCandleQuery("색 4개까지 허용").error).toBeTruthy();
    expect(parseCandleQuery("색 1개도 다르면 안 돼").filters).toEqual({ allowMiss: 0 });
    expect(parseCandleQuery("마지막 7봉 오늘 5% 이상 상승한 종목").filters).toEqual({ todayChange: "up", minTodayChangePct: 5 });
    expect(parseCandleQuery("외국인이 3일간 순매수한 종목").error).toBeTruthy();
  });
  it("이어 묻기는 사진의 조건을 유지하고 사용자가 바꾼 조건만 변경", () => {
    const prev = { pattern, market: "KOSPI", minTradeValueEok: 100, minSimilarity: 90, allowMiss: 0, buyer: "foreign" };
    const last = "match_candles " + JSON.stringify(prev);
    expect(refineCandleQuery("그중 코스닥만", last, { pattern, limit: 10 }).args).toEqual({ ...prev, market: "KOSDAQ" });
    expect(refineCandleQuery("마지막 2개로", last, { pattern, rangePct: 55 }).args).toEqual({ ...prev, last: 2 });
    expect(refineCandleQuery("코스피·코스닥 전체로 다시 찾아줘", last, {}).args).not.toHaveProperty("market");
    const { args } = refineCandleQuery("'오늘 거래대금 100억 이상' 조건은 빼고 다시 찾아줘", last, prev);
    expect(args).not.toHaveProperty("minTradeValueEok");
    expect(args.minSimilarity).toBe(90);
    const price = { ...prev, todayChange: "up", minTodayChangePct: 5 };
    expect(refineCandleQuery("'오늘 등락 5% 이상' 조건은 빼고 다시 찾아줘",
      "match_candles " + JSON.stringify(price), price).args).toEqual(prev);
    expect(refineCandleQuery("거래대금 빼고 코스닥만", last, prev).args).toEqual({ ...args, market: "KOSDAQ" });
    expect(refineCandleQuery("마지막 120봉", last, {}).error).toBeTruthy();
  });
});

describe("차트 사진 전송", () => {
  it("사진은 'AI에게 읽히기'를 눌렀을 때만, 아니면 폰이 읽은 봉(고쳤으면 고친 봉)만 보냄", () => {
    expect(photoPayload(photo, read)).toEqual({ phonePattern: { pattern, total: 12 } });
    const review = { ...read, confidence: "review" as const, confident: false };
    expect(photoPayload(photo, review)).toEqual({ phonePattern: { pattern, total: 12 } }); // 미리보기에 보이는 봉으로 '보내기' = 확인
    const low = { ...read, confidence: "low" as const, confident: false };
    expect(photoPayload(photo, low)).toEqual({ phonePattern: { pattern, total: 12 } });
    expect(photoPayload(photo, { ...low, ok: false, candles: [] })).toBeNull(); // 읽은 봉이 없으면 보낼 게 없음
    expect(photoPayload(photo, { ...low, gaps: [1] })).toBeNull(); // 빈 자리가 남으면 안 보냄 (사이를 건너뛴 모양이 되니까)
    expect(photoPayload(photo, { ...low, gaps: [1] }, { edited: read.candles })?.phonePattern?.edited).toBe(true);
    expect(photoPayload(photo, low, { ai: true })).toEqual({ image: { mime: photo.mime, data: photo.data } });
    expect(photoPayload(photo, null)).toBeNull();
    const edited = read.candles.map((b) => ({ ...b }));
    const r = photoPayload(photo, low, { edited });
    expect(r).toEqual({ phonePattern: { pattern, total: 12, edited: true } });
  });

  it("AI 판독은 적은 개수와 다르면 검색 중단, 폰이 보낸 봉(보여 준·고친 봉)은 그대로, 같은 조건을 검색 엔진에 전달", async () => {
    const ctx = { days: [], ml: null, flows: [] };
    const load = vi.spyOn(tools, "loadCtx").mockResolvedValue(ctx);
    const match = vi.spyOn(tools.TOOL_IMPL, "match_candles").mockResolvedValue({ data: { count: 0 } });
    const ai = vi.spyOn(reader, "readCandles").mockResolvedValue({ ok: true, candles, total: 12, rangePct: 23, ms: 0 });
    const query = (n: number) => [{ role: "user" as const, text: "마지막 " + n + "개, 유사도 90% 이상, 거래대금 100억 이상, 색 0개" }];
    const want = { pattern, minTradeValueEok: 100, minSimilarity: 90, allowMiss: 0 };
    try {
      // AI: '마지막 5개'인데 3개만 읽음 → 검색 안 함
      match.mockClear();
      expect((await ask(query(5), { image: photo })).text).toContain("검색하지 않았어요");
      expect(match).not.toHaveBeenCalled();
      // 폰: 미리보기에 보인(또는 고친) 3개로 보내기를 눌렀으면 그대로 검색 (2026-12-16)
      await ask(query(5), { phone: { pattern, total: 12 } });
      expect(match).toHaveBeenCalledWith(ctx, want);
      for (const opts of [{ phone: { pattern, total: 12 } }, { image: photo }]) {
        match.mockClear();
        const answer = await ask(query(3), opts);
        expect(match).toHaveBeenCalledWith(ctx, want);
        expect(answer.lastQuery).toContain("minSimilarity");
        expect(answer.lastQuery).not.toContain("rangePct");
      }
      // AI: 개수를 안 적었고 사진 속 봉이 3개뿐이면 있는 만큼 (기본 10개를 못 채워도)
      ai.mockResolvedValueOnce({ ok: true, candles, total: 3, rangePct: null, ms: 0 });
      match.mockClear();
      await ask([{ role: "user", text: "이 차트랑 같은 모양 찾아줘" }], { image: photo });
      expect(match).toHaveBeenCalledWith(ctx, { pattern });
    } finally {
      load.mockRestore();
      match.mockRestore();
      ai.mockRestore();
    }
  });
});
