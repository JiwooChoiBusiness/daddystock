import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KrxPortalSession } from "./dataPortal";
import { diffPrices, fetchOfficialDay, portalSettled } from "./official";
import type { KrxDailyRow } from "./openapi";

const apiRow = { ISU_CD: "005930", ISU_NM: "삼성전자", TDD_CLSPRC: "183,700", CMPPREVDD_PRC: "2,900", FLUC_RT: "1.60", ACC_TRDVOL: "10", ACC_TRDVAL: "20", TDD_OPNPRC: "1", TDD_HGPRC: "2", TDD_LWPRC: "1", MKTCAP: "3" };
const screenRow = { ...apiRow, ISU_SRT_CD: "005930", ISU_ABBRV: "삼성전자" };
const calls: { url: string; body: string }[] = [];
let api: () => Response;

beforeEach(() => {
  calls.length = 0;
  vi.useFakeTimers({ now: new Date("2026-12-28T00:20:00Z"), toFake: ["Date"] }); // 12/28 09:20 KST
  vi.stubEnv("KRX_API_KEY", "test");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, body: String(init?.body ?? "") });
    if (url.includes("data-dbg.krx.co.kr")) return api();
    if (url.includes("mdiLoader")) return new Response("<html>", { headers: { "set-cookie": "JSESSIONID=a; Path=/" } });
    return Response.json({ OutBlock_1: String(init?.body).includes("mktId=STK") ? [screenRow] : [] });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("KRX 확정 시세", () => {
  it("공식 API가 되면 그 값을 쓴다", async () => {
    api = () => Response.json({ OutBlock_1: [apiRow] });
    const r = await fetchOfficialDay("20261224");
    expect(r.source).toBe("openapi");
    expect(r.rows[0]).toMatchObject({ code: "005930", close: 183700 });
    expect(calls.every((c) => c.url.includes("data-dbg"))).toBe(true);
  });
  it("공식 API가 막히면(종료·키 만료) 로그인 없는 화면 값으로 대신한다", async () => {
    for (const bad of [() => new Response("", { status: 401 }), () => new Response("<html>종료</html>"), () => { throw new TypeError("fetch failed"); }]) {
      api = bad;
      const r = await fetchOfficialDay("20261224", { patient: true });
      expect(r.source).toBe("portal");
      expect(r.rows[0]).toMatchObject({ code: "005930", name: "삼성전자", close: 183700, change: 2900 });
    }
  });
  it("아직 공개 전이면 첫 시도는 기다리고, 재시도는 화면 값을 쓴다", async () => {
    api = () => Response.json({ OutBlock_1: [] });
    expect((await fetchOfficialDay("20261224", { patient: true })).rows).toHaveLength(0);
    expect(await fetchOfficialDay("20261224")).toMatchObject({ source: "portal", rows: [{ code: "005930" }] });
  });
  it("오늘 날짜는 확정 전이라 받지 않는다", async () => {
    expect((await fetchOfficialDay("20261228")).rows).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });
  it("화면을 열 때 아이디·비밀번호를 보내지 않는다", async () => {
    vi.stubEnv("KRX_LOGIN_ID", "someone");
    vi.stubEnv("KRX_LOGIN_PW", "secret-pw");
    await (await KrxPortalSession.open()).dailyPrices("20261224");
    expect(calls.some((c) => /mbrId|secret-pw|someone|COMS001/.test(c.url + c.body))).toBe(false);
  });
});

describe("화면 값으로 덮어써도 되는지", () => {
  const row = (i: number, close: number) => ({ market: "KOSPI", code: String(i).padStart(6, "0"), name: `종목${i}`, close, volume: 1 }) as KrxDailyRow;
  const old = Array.from({ length: 100 }, (_, i) => row(i, 1000));
  it("몇 종목만 다르면 확정된 값", () => {
    const d = diffPrices(old, old.map((r, i) => (i < 2 ? { ...r, close: 1010 } : r)));
    expect(d).toMatchObject({ compared: 100, closeDiff: 2, volumeDiff: 0, samples: ["종목0 1000→1010", "종목1 1000→1010"] });
    expect(portalSettled(d)).toBe(true);
  });
  it("많이 다르면 아직 넥스트레이드 가격이 섞인 값", () => {
    expect(portalSettled(diffPrices(old, old.map((r, i) => (i < 30 ? { ...r, close: 1010 } : r))))).toBe(false);
  });
  it("저장된 값이 없던 날은 그대로 저장", () => {
    expect(portalSettled(diffPrices([], old))).toBe(true);
  });
});
