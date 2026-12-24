import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { siteOrigin } from "@/lib/server/siteOrigin";

const m = vi.hoisted(() => ({ notify: vi.fn(async () => ["관리자"]) }));
vi.mock("@/lib/krx/snapshot", () => ({
  loadSnapshot: async (d: string) => ({ basDd: d, rows: [], savedAt: 0, source: "portal", final: true }),
  loadMlScores: async (d: string) => ({ basDd: d }),
}));
vi.mock("@/lib/kakao/store", () => ({ listKakaoUsers: async () => [] }));
vi.mock("@/lib/alerts/movers", () => ({ notifyAdmins: m.notify }));
vi.mock("@/lib/paper/store", () => ({ settleAllPaper: async () => ({}) }));

const urls: string[] = [];
const run = async (reply: () => Response) => {
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url);
    return reply();
  });
  const { GET } = await import("@/app/api/cron/check/route");
  // Vercel 예약 작업처럼 배포별 임시 주소로 불림
  return (await GET(new NextRequest("https://daddystock-abc123-team.vercel.app/api/cron/check", { headers: { authorization: "Bearer t" } }))).json();
};

beforeEach(() => {
  urls.length = 0;
  m.notify.mockClear();
  vi.useFakeTimers({ now: new Date("2026-12-28T13:05:00Z"), toFake: ["Date"] }); // 월요일 22:05 KST
  vi.stubEnv("CRON_SECRET", "t");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("밤 점검", () => {
  it("다른 작업은 잠긴 임시 주소가 아니라 대표 주소로 부르고, 문제없으면 조용히 끝난다", async () => {
    const r = await run(() => Response.json({ ok: true, changed: 0 }));
    expect(urls).toEqual(["https://daddystock.vercel.app/api/cron/evening?d=20261228&only=flows"]);
    expect(r.ok).toBe(true);
    expect(m.notify).not.toHaveBeenCalled();
  });
  it("수급이 바뀌었으면 ML도 다시 계산한다", async () => {
    await run(() => Response.json({ ok: true, changed: 12 }));
    expect(urls.at(-1)).toBe("https://daddystock.vercel.app/api/cron/ml?d=20261228");
  });
  it("수급을 다시 못 받으면 관리자에게 알린다", async () => {
    const r = await run(() => new Response("<html>로그인</html>", { status: 401 }));
    expect(r.ok).toBe(false);
    expect(m.notify).toHaveBeenCalledWith(expect.stringContaining("수급 ❌"), "https://daddystock.vercel.app");
  });
});

describe("서버 주소", () => {
  it("내 컴퓨터는 그대로, 배포 주소는 대표 주소로", () => {
    expect(siteOrigin(new NextRequest("http://localhost:3000/x"))).toBe("http://localhost:3000");
    expect(siteOrigin(new NextRequest("https://daddystock.vercel.app/x"))).toBe("https://daddystock.vercel.app");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "example.com");
    expect(siteOrigin(new NextRequest("https://daddystock-abc.vercel.app/x"))).toBe("https://example.com");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(siteOrigin(new NextRequest("https://daddystock-abc.vercel.app/x"))).toBe("https://daddystock-abc.vercel.app");
  });
});
