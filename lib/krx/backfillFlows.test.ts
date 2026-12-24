import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ admin: false, rows: 2650, save: vi.fn(async () => {}), asked: [] as string[] }));
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ market: "KOSPI", code: String(i).padStart(6, "0"), name: "a", foreign: [1, 1] }));
vi.mock("@/lib/admin/auth", () => ({ isAdmin: async () => m.admin }));
vi.mock("@/lib/krx/dataPortal", () => ({
  KrxPortalSession: { open: async () => ({ dailyFlows: async (d: string) => (m.asked.push(d), rows(m.rows)) }) },
}));
vi.mock("@/lib/krx/snapshot", async (orig) => ({ ...(await orig<object>()), loadFlowSnapshot: async (d: string) => ({ basDd: d, rows: rows(2650), savedAt: 0 }), saveFlowSnapshot: m.save }));

const run = async (qs: string) => {
  const { POST } = await import("@/app/api/cron/backfill/route");
  const r = await POST(new NextRequest(`https://daddystock.vercel.app/api/cron/backfill?${qs}`, { method: "POST" }));
  return { status: r.status, body: await r.json() };
};
beforeEach(() => {
  Object.assign(m, { admin: true, rows: 2650, asked: [] });
  m.save.mockClear();
  vi.useFakeTimers({ now: new Date("2026-12-24T13:00:00Z"), toFake: ["Date"] });
  vi.stubEnv("CRON_SECRET", "t");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("지난 수급 다시 받기", () => {
  it("관리자 로그인으로 수급만 — 다른 종류와 일반 사용자는 막힘", async () => {
    expect((await run("kind=flows&dates=20261209,20261210")).body).toMatchObject({ ok: true, done: { "20261209": 2650, "20261210": 2650 } });
    expect(m.save).toHaveBeenCalledTimes(2);
    expect((await run("kind=prices&dates=20261209")).status).toBe(401);
    expect((await run("kind=storage")).status).toBe(401);
    m.admin = false;
    expect((await run("kind=flows&dates=20261209")).status).toBe(401);
    expect(m.save).toHaveBeenCalledTimes(2);
  });
  it("오늘 수급과 덜 받아온 자료는 저장하지 않는다", async () => {
    await run("kind=flows&dates=20261224");
    expect(m.asked).toEqual([]);
    m.rows = 900;
    expect((await run("kind=flows&dates=20261209")).body).toMatchObject({ ok: false, error: "TOO_FEW_ROWS" });
    expect(m.save).not.toHaveBeenCalled();
  });
});
