import { describe, expect, it } from "vitest";
import { bigCaps, recentVideos, spreadBySource, stockBoard, teaserStocks, uniqueItems, type Channel, type FeedItemView } from "./view";
import type { Mention } from "./types";

const H = 3600_000;
const NOW = 1_000 * H;
const m = (code: string, reason?: string): Mention => ({ name: `종목${code}`, code, market: "KOSPI", ...(reason ? { reason } : {}) });
const item = (id: string, hoursAgo: number, mentions: Mention[], status: FeedItemView["status"] = "done"): FeedItemView => ({ id, sourceId: "s", url: `u/${id}`, title: `원래 제목 ${id}`, short: `짧은 ${id}`, publishedAt: NOW - hoursAgo * H, status, mentions });
const ch = (id: string, items: FeedItemView[]): Channel => ({ id, name: `채널${id}`, items });
const BIG = new Set(["005930"]);

describe("인플루언서 화면 (종목 중심)", () => {
  it("많이 나온 종목: 채널 수 → 언급 수 → 최근 순, 같은 영상은 한 번, 코드 없는 이름은 뺌", () => {
    const chs = [
      ch("A", [item("a1", 2, [m("005930", "외국인 매도"), m("111111")]), item("a2", 5, [m("111111", "수주 기대"), { name: "엔비디아" }])]),
      ch("B", [item("b1", 3, [m("005930"), m("222222")]), item("b2", 4, [m("333333")])]),
      ch("C", [item("c1", 1, [m("005930"), m("222222"), m("222222")]), item("c2", 30, [m("444444")]), item("c3", 1, [m("555555")], "pending")]),
    ];
    const b = stockBoard(chs, NOW, BIG);
    expect(b.hours).toBe(24);
    expect(b.stocks.map((s) => `${s.code}:${s.channels}:${s.mentions.length}`)).toEqual(["005930:3:3", "222222:2:2", "111111:1:2", "333333:1:1"]);
    const s1 = b.stocks.find((s) => s.code === "111111")!;
    expect(s1.mentions.map((x) => x.title)).toEqual(["짧은 a1", "짧은 a2"]); // 새 것부터, 짧은 제목
    expect(s1.mentions[1].reason).toBe("수주 기대");
    expect(b.stocks[0].big).toBe(true);
  });

  it("대형주 말고 3개가 안 되면 사흘로 넓힘", () => {
    const chs = [ch("A", [item("a1", 2, [m("005930"), m("111111")]), item("a2", 50, [m("222222")]), item("a3", 60, [m("333333")]), item("a4", 100, [m("444444")])])];
    const b = stockBoard(chs, NOW, BIG);
    expect(b.hours).toBe(72);
    expect(b.stocks.map((s) => s.code).sort()).toEqual(["005930", "111111", "222222", "333333"]);
    expect(stockBoard([ch("A", [])], NOW, BIG)).toEqual({ hours: 72, stocks: [] });
  });

  it("홈 줄: 대형주 아닌 것 먼저", () => {
    const chs = [ch("A", [item("a1", 1, [m("005930"), m("111111")])]), ch("B", [item("b1", 1, [m("005930")])])];
    expect(teaserStocks(stockBoard(chs, NOW, BIG).stocks).map((s) => s.code)).toEqual(["111111", "005930"]);
  });

  it("최근 영상: 이틀 안 것, 모자라면 최근 몇 개 (실패한 요약은 뺌)", () => {
    const chs = [ch("A", [item("a1", 1, []), item("a2", 60, []), item("a3", 2, [], "failed")]), ch("B", [item("b1", 10, [], "pending")])];
    expect(recentVideos(chs, NOW, 48, 2).map((v) => `${v.id}:${v.source}`)).toEqual(["a1:채널A", "b1:채널B"]);
    expect(recentVideos(chs, NOW, 48, 3).map((v) => v.id)).toEqual(["a1", "b1", "a2"]);
  });

  it("대형주: 시가총액 상위, 시총 없으면 삼성전자·SK하이닉스", () => {
    expect([...bigCaps([{ code: "a", mktcap: 5 }, { code: "b", mktcap: 9 }, { code: "c", mktcap: 7 }])].sort()).toEqual(["b", "c"]);
    expect([...bigCaps([{ code: "a" }])]).toEqual(["005930", "000660"]);
  });

  it("같은 채널 같은 제목은 한 번 (새 것 남김), 채널마다 2개씩 먼저", () => {
    expect(uniqueItems([{ id: 1, title: "코스닥 3% 급등" }, { id: 2, title: "코스닥  3%  급등" }, { id: 3, title: "다른 영상" }]).map((x) => x.id)).toEqual([1, 3]);
    const dup = { ...item("a2", 3, [m("111111")]), title: "원래 제목 a1" };
    expect(stockBoard([ch("A", [item("a1", 1, [m("111111")]), dup])], NOW, BIG).stocks[0].mentions).toHaveLength(1);
    const vs = ["A", "A", "A", "B", "A", "C"].map((source, i) => ({ source, i }));
    expect(spreadBySource(vs).map((v) => v.i)).toEqual([0, 1, 3, 5, 2, 4]);
  });
});
