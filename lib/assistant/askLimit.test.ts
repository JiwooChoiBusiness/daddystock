// 질문 횟수 제한: 로그인한 가족은 없음, 게스트·로그인 없는 접속만 (2026-12-26)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/assistant/route";
import * as auth from "@/lib/auth/current";
import * as store from "@/lib/server/objectStore";
import * as router from "./router";
import * as qlog from "./qlog";

const ask = () => POST(new NextRequest("http://localhost/api/assistant", {
  method: "POST", body: JSON.stringify({ history: [{ role: "user", text: "MACD 교차" }] }), headers: { "content-type": "application/json" },
}));
const viewer = (id: string, role: "admin" | "user" = "user") =>
  vi.spyOn(auth, "currentViewer").mockResolvedValue({ id, name: "이름", role, status: "active", sessionVersion: 0, createdAt: 0, updatedAt: 0 });

describe("질문 횟수 제한", () => {
  let hits: ReturnType<typeof vi.spyOn>;
  let run: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubEnv("GEMINI_API_KEY", "mock");
    vi.stubEnv("CRON_SECRET", "");
    vi.spyOn(store, "storeEnabled").mockReturnValue(true);
    vi.spyOn(qlog, "writeQLog").mockResolvedValue();
    // 게스트 자신의 5번은 아직 남았고, 접속·전체 횟수는 다 쓴 상태
    hits = vi.spyOn(store, "hitCounter").mockImplementation(async (key: string) => (key.startsWith("rl:guest:") ? 1 : 9999));
    run = vi.spyOn(router, "runAssistant").mockResolvedValue({ text: "답", model: "m", steps: [], calls: [] } as never);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("가족 계정은 횟수를 세지 않고 답함", async () => {
    for (const role of ["user", "admin"] as const) {
      viewer("family", role);
      expect((await ask()).status).toBe(200);
    }
    expect(run).toHaveBeenCalledTimes(2);
    expect(hits).not.toHaveBeenCalled();
  });
  it("게스트와 로그인 없는 접속은 그대로 막음", async () => {
    viewer("g_0123456789abcdef");
    expect([(await ask()).status, run.mock.calls.length]).toEqual([429, 0]);
    vi.spyOn(auth, "currentViewer").mockResolvedValue(null);
    expect([(await ask()).status, run.mock.calls.length]).toEqual([429, 0]);
  });
});
