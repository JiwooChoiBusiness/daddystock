import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { FlowSnapshot } from "@/lib/krx/flows";
import type { DerivedSnapshot, IndexSnapshot, KrxSnapshot, StockMetaSnapshot } from "@/lib/krx/snapshot";
import { parseCorpCodes, unzipFirst } from "@/lib/dart/disclosures";
import { TOOL_IMPL, type Ctx } from "./tools";

const row = (code: string, name: string, changePct: number, close = 10000, tradeValue = 5e9, market: "KOSPI" | "KOSDAQ" = "KOSPI"): KrxDailyRow => ({
  market, code, name, close, change: 0, changePct, sector: "", open: close, high: close, low: close, tradeValue,
});
const today: KrxSnapshot = {
  basDd: "20261204",
  savedAt: 0,
  rows: [row("005930", "삼성전자", -6.07, 188800, 5e12), row("000660", "SK하이닉스", -5.98, 500000, 7e12), row("042700", "한미반도체", 3, 90000, 3e11, "KOSDAQ"), row("068270", "셀트리온", 1, 217000, 1e11)],
};
const meta: StockMetaSnapshot = {
  basDd: "20261204",
  savedAt: 0,
  rows: { "005930": { ind: "전기·전자", per: 28.6, pbr: 2.95 }, "000660": { ind: "전기·전자", per: 8, pbr: 2 }, "042700": { ind: "반도체", per: 40 }, "068270": { ind: "제약", per: 60 } },
};
const derived: DerivedSnapshot = {
  basDd: "20261204",
  savedAt: 0,
  rows: [
    { market: "KOSPI", code: "005930", ma20: 195000, ret20: -3, hi52: 210500, newHigh52: false, days: 250, tvRatio: 1.5 },
    { market: "KOSPI", code: "000660", ma20: 480000, ret20: 10, hi52: 500000, newHigh52: true, days: 250, tvRatio: 3.2 },
    { market: "KOSDAQ", code: "042700", ret20: 20, hi52: 95000, newHigh52: false, days: 250 },
    { market: "KOSPI", code: "068270", ret20: 2, hi52: 230000, days: 250 },
  ],
};
const flowDays: FlowSnapshot[] = ["20261202", "20261203", "20261204"].map((basDd, i) => ({
  basDd,
  savedAt: 0,
  rows: [
    { market: "KOSPI", code: "005930", name: "삼성전자", foreign: [[100e8, 1], [200e8, 1], [-50e8, 1]][i] as [number, number], institution: [10e8, 1] },
    { market: "KOSPI", code: "000660", name: "SK하이닉스", foreign: [300e8, 1], institution: [-20e8, 1] },
  ],
}));
const idx = (basDd: string, kospi: number, kosdaq: number): IndexSnapshot => ({
  basDd,
  savedAt: 0,
  rows: [
    { family: "KOSPI", name: "코스피", close: kospi, change: 0, changePct: 0, open: 0, high: 0, low: 0, tradeValue: 0, mktcap: 0 },
    { family: "KOSDAQ", name: "코스닥", close: kosdaq, change: 0, changePct: 0, open: 0, high: 0, low: 0, tradeValue: 0, mktcap: 0 },
  ],
});
const ctx: Ctx = {
  days: [today],
  flows: flowDays,
  ml: null,
  derived: async () => derived,
  meta: async () => meta,
  indexDays: async (n) => Array.from({ length: 30 }, (_, i) => idx(String(20261101 + i), 2500 + i * 10, 800 - i)).slice(-n),
  flowsUntil: async (n) => flowDays.slice(-n),
};
type Data = { top: { columns: string[]; rows: (string | number | null)[][] }; stats?: Record<string, unknown>; error?: string; availableIndustries?: string[] };

describe("확장 도구", () => {
  it("업종 요약: 업종 이름 일부로 찾고, 없으면 있는 업종 목록을 돌려줌", async () => {
    const r = (await TOOL_IMPL.sector_summary(ctx, { industry: "전기전자" })).data as Data;
    expect(r.top.rows.map((x) => x[0])).toEqual(["SK하이닉스", "삼성전자"]); // 거래대금 순
    expect(r.stats?.count).toBe(2);
    const none = (await TOOL_IMPL.sector_summary(ctx, { industry: "우주항공" })).data as Data;
    expect(none.error).toBeTruthy();
    expect(none.availableIndustries).toContain("반도체");
  });

  it("지수: 대표 지수와 기간 수익률", async () => {
    const r = (await TOOL_IMPL.index_status(ctx, {})).data as Data;
    expect(r.top.rows.map((x) => x[0])).toEqual(["코스피", "코스닥"]);
    expect(r.top.rows[0][3]).toBeCloseTo(((2790 / 2740) - 1) * 100, 1); // 5일
  });

  it("투자자 기간 누적: 연속이 아니어도 기간 합계로 순위", async () => {
    const r = (await TOOL_IMPL.rank_investor_net(ctx, { investor: "foreign", days: 3 })).data as Data;
    expect(r.top.rows.map((x) => [x[0], x[2]])).toEqual([["SK하이닉스", 900], ["삼성전자", 250]]);
  });

  it("종목 비교: 업종·PER·20일 수익률·외국인 누적", async () => {
    const r = (await TOOL_IMPL.compare_stocks(ctx, { queries: ["삼성전자", "하이닉스"] })).data as Data;
    const cols = r.top.columns;
    expect(r.top.rows).toHaveLength(2);
    expect(r.top.rows[1][cols.indexOf("업종")]).toBe("전기·전자");
    expect(r.top.rows[1][cols.indexOf("PER")]).toBe(8);
    expect(r.top.rows[0][cols.indexOf("외국인20일억")]).toBe(250);
  });

  it("만능 검색: PER 상한·52주 신고가·거래량 급증·업종 조건", async () => {
    const per = (await TOOL_IMPL.screen_stocks(ctx, { maxPer: 30 })).data as Data;
    expect(per.top.rows.map((x) => x[0]).sort()).toEqual(["SK하이닉스", "삼성전자"]);
    const hi = (await TOOL_IMPL.screen_stocks(ctx, { newHigh52w: true })).data as Data;
    expect(hi.top.rows.map((x) => x[0])).toEqual(["SK하이닉스"]);
    const spike = (await TOOL_IMPL.screen_stocks(ctx, { minVolumeRatio: 3 })).data as Data;
    expect(spike.top.rows.map((x) => x[0])).toEqual(["SK하이닉스"]);
    const ind = (await TOOL_IMPL.screen_stocks(ctx, { industry: "반도체" })).data as Data;
    expect(ind.top.rows.map((x) => x[0])).toEqual(["한미반도체"]);
  });

  it("종목 깊이 보기에 업종·PER·장기 지표가 붙음", async () => {
    const d = (await TOOL_IMPL.get_stock({ ...ctx, longDays: async () => [today] }, { query: "삼성전자" })).data as { industry: string; valuation: { PER: number }; longTerm: { "52주고점": number } };
    expect(d.industry).toBe("전기·전자");
    expect(d.valuation.PER).toBe(28.6);
    expect(d.longTerm["52주고점"]).toBe(210500);
  });
});

describe("DART 고유번호 표", () => {
  it("ZIP을 풀고 상장사(종목코드 있는 것)만 고른다", () => {
    const xml = Buffer.from(
      "<result><list><corp_code>00126380</corp_code><corp_name>삼성전자</corp_name><stock_code>005930</stock_code></list><list><corp_code>00999999</corp_code><corp_name>비상장</corp_name><stock_code> </stock_code></list></result>",
      "utf8"
    );
    const data = deflateRawSync(xml);
    const name = Buffer.from("CORPCODE.xml");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(0, 42);
    const cdOff = 30 + name.length + data.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt32LE(cdOff, 16);
    const zip = Buffer.concat([local, name, data, cd, name, eocd]);
    expect(parseCorpCodes(unzipFirst(zip).toString("utf8"))).toEqual({ "005930": "00126380" });
  });
});
