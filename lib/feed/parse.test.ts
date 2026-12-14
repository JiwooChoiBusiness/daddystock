import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { baseDay, cleanText, itemsFromYoutube, matchStock, mentionPerf, newsFromRss, plannedSteps, sourceStats } from "./parse";
import type { Mention } from "./types";

const row = (code: string, name: string, market: "KOSPI" | "KOSDAQ" = "KOSPI", tv = 1e9): KrxDailyRow => ({ market, code, name, close: 1000, change: 0, changePct: 0, sector: "", tradeValue: tv });
const rows = [row("005930", "삼성전자", "KOSPI", 9e12), row("005935", "삼성전자우", "KOSPI", 1e11), row("000660", "SK하이닉스"), row("247540", "에코프로비엠", "KOSDAQ"), row("086520", "에코프로", "KOSDAQ")];
const all = () => true;

describe("인플루언서·소식 정리", () => {
  it("구글 뉴스 RSS: 제목 끝 언론사 떼고, 엔티티·CDATA 풀고, 링크 없는 건 뺌", () => {
    const xml = `<rss><channel><title>x</title>
<item><title>[증시-마감] 코스피 1.3% &quot;상승&quot; - 연합인포맥스</title><link>https://news.google.com/rss/articles/AAA?oc=5&amp;x=1</link><guid isPermaLink="false">AAA</guid><pubDate>Mon, 14 Dec 2026 07:04:05 GMT</pubDate><description>&lt;a href="#"&gt;무시&lt;/a&gt;</description><source url="https://news.einfomax.co.kr">연합인포맥스</source></item>
<item><title><![CDATA[코스닥 외국인 & 기관 매수 - 한국경제]]></title><link>https://news.google.com/rss/articles/BBB</link><pubDate>Mon, 14 Dec 2026 08:00:00 GMT</pubDate><source url="https://www.hankyung.com">한국경제</source></item>
<item><title>링크 없음</title><source url="x">y</source></item>
<item><title>코스피 반등 - https://www.theconnectmoney.com/</title><link>https://news.google.com/rss/articles/CCC</link><guid>CCC</guid><source url="https://www.theconnectmoney.com/">https://www.theconnectmoney.com/</source></item>
</channel></rss>`;
    const n = newsFromRss(xml, "코스피 증시").filter((x) => x.id !== "CCC");
    expect(n).toEqual([
      { id: "AAA", title: '[증시-마감] 코스피 1.3% "상승"', url: "https://news.google.com/rss/articles/AAA?oc=5&x=1", press: "연합인포맥스", publishedAt: Date.parse("2026-12-14T07:04:05Z"), desc: "", query: "코스피 증시" },
      { id: "https://news.google.com/rss/articles/BBB", title: "코스닥 외국인 & 기관 매수", url: "https://news.google.com/rss/articles/BBB", press: "한국경제", publishedAt: Date.parse("2026-12-14T08:00:00Z"), desc: "", query: "코스피 증시" },
    ]);
    expect(newsFromRss(xml, "q").find((x) => x.id === "CCC")).toMatchObject({ press: "theconnectmoney.com", title: "코스피 반등" }); // 이름 대신 주소만 오면 주소를 짧게
    expect(cleanText("a &lt;b&gt;  c")).toBe("a <b> c");
  });

  it("유튜브 업로드 목록 → 새 영상 (비공개·삭제 영상은 뺌)", () => {
    const items = itemsFromYoutube({ items: [{ snippet: { title: "삼성전자 지금 사도 될까", description: "설명" }, contentDetails: { videoId: "abc", videoPublishedAt: "2026-12-13T23:00:00Z" } }, { snippet: { title: "Private video" }, contentDetails: { videoId: "x" } }] }, "3protv");
    expect(items).toEqual([{ id: "abc", sourceId: "3protv", url: "https://www.youtube.com/watch?v=abc", title: "삼성전자 지금 사도 될까", publishedAt: Date.parse("2026-12-13T23:00:00Z"), desc: "설명", status: "pending" }]);
  });

  it("종목 이름 → 코드: 같은 이름 우선, 비슷하면 한쪽이 다른 쪽을 포함할 때만", () => {
    expect(matchStock(rows, "삼성전자", all)?.code).toBe("005930");
    expect(matchStock(rows, "삼성 전자", all)?.code).toBe("005930");
    expect(matchStock(rows, "하이닉스", all)).toBeNull(); // 'SK하이닉스'가 '하이닉스'로 시작하진 않음
    expect(matchStock(rows, "SK하이닉스", all)?.market).toBe("KOSPI");
    expect(matchStock(rows, "에코프로", all)?.code).toBe("086520");
    expect(matchStock(rows, "테슬라", all)).toBeNull();
  });

  it("기준일: 개장일 15:20 전이면 그날, 아니면 다음 개장일", () => {
    const days = ["20261211", "20261214", "20261215"];
    expect(baseDay(Date.parse("2026-12-14T08:00:00+09:00"), days)).toBe("20261214");
    expect(baseDay(Date.parse("2026-12-14T16:00:00+09:00"), days)).toBe("20261215");
    expect(baseDay(Date.parse("2026-12-12T10:00:00+09:00"), days)).toBe("20261214"); // 토요일
    expect(baseDay(Date.parse("2026-12-15T18:00:00+09:00"), days)).toBeNull(); // 아직 다음 날 시세 없음
  });

  it("언급 뒤 성과: 1·5일 뒤와 지금까지, 지수 대비", () => {
    const days = ["d0", "d1", "d2", "d3", "d4", "d5", "d6"];
    const stock = new Map(days.map((d, i) => [d, 100 + i * 2]));
    const index = new Map(days.map((d, i) => [d, 1000 + i * 5]));
    const p = mentionPerf("d0", days, stock, index)!;
    expect(p).toMatchObject({ base: "d0", at: "d6", r1: 2, r5: 10, rNow: 12, i1: 0.5, i5: 2.5, iNow: 3 });
    expect(p.r20).toBeUndefined();
    expect(mentionPerf("dx", days, stock, index)).toBeNull();
  });

  it("사람별 집계: 긍정·부정 따로, 5일 뒤 오른 비율·평균", () => {
    const m = (stance: Mention["stance"], r5?: number, i5 = 1): Mention => ({ name: "x", code: "005930", stance, perf: r5 == null ? undefined : { base: "d", at: "d", r5, i5 } });
    const s = sourceStats([m("pos", 4), m("pos", -2), m("pos"), m("neg", -6, -1), m("neu", 3), { name: "해외", stance: "pos" }], "d9");
    expect(s.pos).toEqual({ n: 3, n5: 2, up5: 1, avg5: 1, idx5: 1 });
    expect(s.neg).toEqual({ n: 1, n5: 1, up5: 0, avg5: -6, idx5: -1 });
    expect(s.neu).toBe(1);
  });

  it("예약 작업: 한국 시간에 맞춰 할 일", () => {
    const at = (h: number) => new Date(Date.parse(`2026-12-14T${String(h).padStart(2, "0")}:10:00+09:00`));
    expect([...plannedSteps(at(8), true)].sort()).toEqual(["summarize", "youtube"]);
    expect([...plannedSteps(at(10), true)].sort()).toEqual(["news", "summarize"]);
    expect([...plannedSteps(at(19), true)].sort()).toEqual(["news", "perf", "summarize", "youtube"]);
    expect([...plannedSteps(at(22), true)].sort()).toEqual(["perf", "summarize"]);
    expect([...plannedSteps(at(12), false)].sort()).toEqual(["news", "summarize", "youtube"]);
    expect([...plannedSteps(at(19), false)]).toEqual(["summarize"]);
  });

  it("요약 말투: 합쇼체를 해요체로", async () => {
    const { toHaeyo } = await import("./summarize");
    expect(toHaeyo("시황을 짚어봅니다. 전망을 이야기합니다. 기대가 됩니다.")).toBe("시황을 짚어봐요. 전망을 이야기해요. 기대가 돼요.");
  });
});
