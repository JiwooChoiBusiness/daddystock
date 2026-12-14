import { describe, expect, it } from "vitest";
import { homeRows, verdict, type FeedItemView } from "./view";
import type { Mention } from "./types";

const m = (code: string, stance: Mention["stance"], perf?: Mention["perf"]): Mention => ({ name: code, code, market: "KOSPI", stance, perf });
const item = (id: string, at: number, mentions: Mention[], status: FeedItemView["status"] = "done"): FeedItemView => ({ id, sourceId: "s", url: `u/${id}`, title: `영상 ${id}`, publishedAt: at, status, mentions });

describe("인플루언서 화면", () => {
  it("맞았는지: 5일 뒤 방향이 말한 쪽과 같으면 맞음", () => {
    expect(verdict(m("a", "pos", { base: "d", at: "d", r5: 3 }))).toEqual({ text: "맞았어요", ok: true });
    expect(verdict(m("a", "pos", { base: "d", at: "d", r5: -1 }))).toEqual({ text: "빗나갔어요", ok: false });
    expect(verdict(m("a", "neg", { base: "d", at: "d", r5: -2 }))).toEqual({ text: "맞았어요", ok: true });
    expect(verdict(m("a", "pos", { base: "d", at: "d", rNow: 1 }))?.ok).toBeNull();
    expect(verdict(m("a", "neu", { base: "d", at: "d", r5: 3 }))).toBeNull();
    expect(verdict(m("a", "pos"))).toBeNull();
  });

  it("홈 최근 언급: 사람마다 하나씩 먼저, 같은 종목은 한 번, 언급만은 뺌", () => {
    const people = [
      { name: "A", items: [item("a1", 50, [m("005930", "pos"), m("000660", "pos")]), item("a2", 40, [m("247540", "neg")])] },
      { name: "B", items: [item("b1", 45, [m("005930", "pos"), m("035420", "neu")])] },
      { name: "C", items: [item("c1", 30, [m("035720", "neg")]), item("c2", 60, [], "pending")] },
    ];
    const rows = homeRows(people);
    expect(rows.map((r) => (r.kind === "mention" ? `${r.person}:${r.mention.code}` : r.key))).toEqual(["A:005930", "A:000660", "C:035720"]); // 2차: 남은 자리는 같은 영상의 다른 종목으로
  });

  it("종목 언급이 모자라면 최근 영상 제목으로 채움", () => {
    const rows = homeRows([{ name: "A", items: [item("a1", 50, []), item("a2", 40, [m("005930", "pos")])] }]);
    expect(rows.map((r) => r.kind)).toEqual(["video", "mention"]);
    expect(homeRows([{ name: "A", items: [] }])).toEqual([]);
    // '언급만' 종목이 영상 제목보다 먼저
    const r2 = homeRows([{ name: "A", items: [item("a1", 60, []), item("a2", 50, [m("005930", "neu")]), item("a3", 40, [m("000660", "pos")])] }]);
    expect(r2.map((r) => (r.kind === "mention" ? `${r.mention.code}:${r.mention.stance}` : r.kind))).toEqual(["video", "005930:neu", "000660:pos"]);
    expect(homeRows([{ name: "A", items: [item("a1", 60, []), item("a2", 50, [m("005930", "neu")])] }], 1).map((r) => r.kind)).toEqual(["mention"]);
  });
});
