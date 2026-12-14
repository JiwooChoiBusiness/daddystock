import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/report/llm", () => ({ generateCalls: vi.fn() }));
import { digestInput, parseDigest } from "./digest";
import type { FeedItem, NewsItem } from "./types";

const H = 3600_000;
const NOW = 1_000 * H;
const news = (id: string, hoursAgo: number): NewsItem => ({ id, title: `기사 ${id}`, url: `https://x/${id}`, press: "언론", publishedAt: NOW - hoursAgo * H, desc: "", query: "q" });
const video = (id: string, hoursAgo: number, status: FeedItem["status"] = "done"): FeedItem & { source: string } => ({ id, sourceId: "s", source: "채널", url: "", title: id, publishedAt: NOW - hoursAgo * H, desc: "", status, summary: status === "done" ? "요약" : undefined, summarizedAt: NOW - hoursAgo * H + 600_000 });

describe("오늘 한 줄·뉴스 묶음", () => {
  it("재료: 최근 하루 뉴스(5개 미만이면 최근 30개), 요약 끝난 최근 하루 영상, 기준 시각", () => {
    const ns = [news("a", 1), news("b", 2), news("c", 3), news("d", 4), news("e", 5), news("old", 40)];
    const inp = digestInput(ns, [video("v1", 2), video("v2", 30), video("v3", 1, "pending")], NOW);
    expect(inp.news.map((n) => n.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(inp.videos.map((v) => v.id)).toEqual(["v1"]);
    expect(inp.basis).toBe(NOW - 1 * H); // 가장 새 뉴스
    expect(digestInput([news("x", 50), news("y", 30)], [], NOW).news.map((n) => n.id)).toEqual(["y", "x"]); // 주말: 하루 안 뉴스가 모자라면 최근 것
  });

  it("AI 답 정리: 번호는 1부터, 없는 번호·겹치는 기사 버림, 기사 많은 묶음 먼저, 합쇼체 → 해요체", () => {
    const ns = [news("a", 1), news("b", 2), news("c", 3)];
    const d = parseDigest({ headline: "코스피가 반등했습니다.", topics: [{ title: "반등", news: [1] }, { title: "금리", news: [2, 3, 1, 9] }, { title: "빈 묶음", news: [7] }, { title: "", news: [2] }] }, ns);
    expect(d).toEqual({ headline: "코스피가 반등했습니다.", topics: [{ title: "금리", ids: ["b", "c"] }, { title: "반등", ids: ["a"] }] });
    expect(parseDigest({ headline: "시장이 쉬어 갑니다" }, ns)?.headline).toBe("시장이 쉬어 갑니다");
    expect(parseDigest({ headline: "흐름을 짚어봅니다" }, ns)?.headline).toBe("흐름을 짚어봐요");
    expect(parseDigest({ topics: [] }, ns)).toBeNull();
  });
});
