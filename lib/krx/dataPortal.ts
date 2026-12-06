// KRX 정보데이터시스템(data.krx.co.kr) — 투자자별 순매수 (서버 전용)
// 공식 OPEN API에 투자자별 거래실적이 없어 회원 로그인 세션으로 화면 데이터를 받는다.
// 계정: KRX_LOGIN_ID / KRX_LOGIN_PW (아이디·비밀번호 회원). 값은 로그에 남기지 않는다.
// 주의: 비공식 경로라 KRX가 화면·로그인 방식을 바꾸면 실패할 수 있다 → 호출부는 실패를 격리할 것.
import type { KrxDailyRow, KrxMarket } from "./openapi";
import type { IndexRow, StockMeta } from "./snapshot";
import { INVESTOR_CODE, INVESTORS, type FlowRow, type Investor, type NetFlow } from "./flows";

const BASE = "https://data.krx.co.kr";
const LOGIN_PAGE = `${BASE}/contents/MDC/COMS/client/MDCCOMS001.cmd`;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const MKT_ID: Record<KrxMarket, string> = { KOSPI: "STK", KOSDAQ: "KSQ" };

export class KrxPortalError extends Error {}

export function portalConfigured(): boolean {
  return !!process.env.KRX_LOGIN_ID && !!process.env.KRX_LOGIN_PW;
}

const num = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/** 로그인된 세션 (쿠키 보관) */
export class KrxPortalSession {
  private jar = new Map<string, string>();

  private async req(url: string, init: RequestInit & { form?: Record<string, string>; referer?: string } = {}) {
    const headers: Record<string, string> = { "User-Agent": UA };
    if (this.jar.size) headers.Cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (init.form) {
      headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
      headers["X-Requested-With"] = "XMLHttpRequest";
    }
    if (init.referer) headers.Referer = init.referer;
    const res = await fetch(url, {
      method: init.form ? "POST" : "GET",
      headers,
      body: init.form ? new URLSearchParams(init.form).toString() : undefined,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    for (const c of res.headers.getSetCookie()) {
      const kv = c.split(";")[0];
      const i = kv.indexOf("=");
      if (i > 0) this.jar.set(kv.slice(0, i).trim(), kv.slice(i + 1));
    }
    return res;
  }

  static async login(): Promise<KrxPortalSession> {
    if (!portalConfigured()) throw new KrxPortalError("KRX_LOGIN_ID/PW 미설정");
    const s = new KrxPortalSession();
    await s.req(LOGIN_PAGE);
    await s.req(`${BASE}/contents/MDC/COMS/client/view/login.jsp?site=mdc`);
    const form = {
      mbrNm: "",
      telNo: "",
      di: "",
      certType: "",
      mbrId: process.env.KRX_LOGIN_ID!,
      pw: process.env.KRX_LOGIN_PW!,
    };
    const post = async (extra: Record<string, string> = {}) => {
      const res = await s.req(`${BASE}/contents/MDC/COMS/client/MDCCOMS001D1.cmd`, { form: { ...form, ...extra }, referer: LOGIN_PAGE });
      const body = (await res.json().catch(() => ({}))) as { _error_code?: string; _error_message?: string };
      return body;
    };
    let r = await post();
    if (r._error_code === "CD011") r = await post({ skipDup: "Y" }); // 다른 곳에 로그인돼 있으면 그 세션을 끊고 진행
    if (r._error_code !== "CD001") throw new KrxPortalError(`KRX 로그인 실패 (${r._error_code ?? "응답 없음"})`);
    return s;
  }

  /** 하루치 시장·투자자별 전 종목 순매수 (거래가 있던 종목만) */
  async netBuying(market: KrxMarket, investor: Investor, basDd: string) {
    const res = await this.req(`${BASE}/comm/bldAttendant/getJsonData.cmd`, {
      referer: `${BASE}/contents/MDC/MDI/mdiLoader/index.cmd?menuId=MDC0201020303`,
      form: {
        bld: "dbms/MDC/STAT/standard/MDCSTAT02401",
        locale: "ko_KR",
        mktId: MKT_ID[market],
        invstTpCd: INVESTOR_CODE[investor],
        strtDd: basDd,
        endDd: basDd,
        share: "1",
        money: "1",
        csvxls_isNo: "false",
      },
    });
    const text = await res.text();
    if (!res.ok || text.trim() === "LOGOUT") throw new KrxPortalError(`KRX 데이터 조회 실패 (${res.status} ${text.slice(0, 20)})`);
    const body = JSON.parse(text) as { output?: Record<string, unknown>[] };
    return (body.output ?? []).map((r) => ({
      code: String(r.ISU_SRT_CD ?? "").trim(),
      name: String(r.ISU_NM ?? "").trim(),
      flow: [num(r.NETBID_TRDVAL), num(r.NETBID_TRDVOL)] as NetFlow,
    }));
  }

  private async block(form: Record<string, string>): Promise<Record<string, unknown>[]> {
    const res = await this.req(`${BASE}/comm/bldAttendant/getJsonData.cmd`, {
      referer: `${BASE}/contents/MDC/MDI/mdiLoader/index.cmd?menuId=MDC0201`,
      form: { locale: "ko_KR", csvxls_isNo: "false", ...form },
    });
    const text = await res.text();
    if (!res.ok || text.trim() === "LOGOUT") throw new KrxPortalError(`KRX 조회 실패 (${form.bld} ${res.status})`);
    const body = JSON.parse(text) as Record<string, unknown>;
    const key = Object.keys(body).find((k) => Array.isArray(body[k]));
    return key ? (body[key] as Record<string, unknown>[]) : [];
  }

  /** 종목별 업종·PER·PBR·EPS·BPS·주당배당·배당수익률 (업종분류 현황 + PER/PBR 화면) */
  async stockMeta(basDd: string): Promise<Record<string, StockMeta>> {
    const [stk, ksq, val] = await Promise.all([
      this.block({ bld: "dbms/MDC/STAT/standard/MDCSTAT03901", mktId: "STK", trdDd: basDd, money: "1" }),
      this.block({ bld: "dbms/MDC/STAT/standard/MDCSTAT03901", mktId: "KSQ", segTpCd: "ALL", trdDd: basDd, money: "1" }),
      this.block({ bld: "dbms/MDC/STAT/standard/MDCSTAT03501", searchType: "1", mktId: "ALL", trdDd: basDd }),
    ]);
    const out: Record<string, StockMeta> = {};
    for (const r of [...stk, ...ksq]) {
      const code = String(r.ISU_SRT_CD ?? "").trim();
      const ind = String(r.IDX_IND_NM ?? "").trim();
      if (code && ind) out[code] = { ...out[code], ind };
    }
    const opt = (v: unknown) => {
      const s = String(v ?? "").replace(/,/g, "").trim();
      if (!s || s === "-") return undefined;
      const n = Number(s);
      return Number.isFinite(n) ? n : undefined;
    };
    for (const r of val) {
      const code = String(r.ISU_SRT_CD ?? "").trim();
      if (!code) continue;
      out[code] = { ...out[code], per: opt(r.PER), pbr: opt(r.PBR), eps: opt(r.EPS), bps: opt(r.BPS), dps: opt(r.DPS), dy: opt(r.DVD_YLD) };
    }
    return out;
  }

  /** 하루치 지수 시세 (코스피 계열 02 · 코스닥 계열 03). 값이 '-'인 지수는 뺀다 */
  async indices(basDd: string): Promise<IndexRow[]> {
    const fam = [
      ["KOSPI", "02"],
      ["KOSDAQ", "03"],
    ] as const;
    const parts = await Promise.all(
      fam.map(async ([family, code]) =>
        (await this.block({ bld: "dbms/MDC/STAT/standard/MDCSTAT00101", idxIndMidclssCd: code, trdDd: basDd, share: "2", money: "3" }))
          .map((r): IndexRow => ({
            family,
            name: String(r.IDX_NM ?? "").trim(),
            close: num(r.CLSPRC_IDX),
            change: num(r.CMPPREVDD_IDX),
            changePct: num(r.FLUC_RT),
            open: num(r.OPNPRC_IDX),
            high: num(r.HGPRC_IDX),
            low: num(r.LWPRC_IDX),
            tradeValue: num(r.ACC_TRDVAL),
            mktcap: num(r.MKTCAP),
          }))
          .filter((r) => r.name && r.close > 0)
      )
    );
    return parts.flat();
  }

  /** 하루치 전 종목 시세 (공식 API와 같은 필드). 장 마감 후 당일 데이터를 바로 받을 수 있다 */
  async dailyPrices(basDd: string): Promise<KrxDailyRow[]> {
    const markets = ["KOSPI", "KOSDAQ"] as const;
    const results = await Promise.all(
      markets.map(async (market) => {
        const res = await this.req(`${BASE}/comm/bldAttendant/getJsonData.cmd`, {
          referer: `${BASE}/contents/MDC/MDI/mdiLoader/index.cmd?menuId=MDC0201020101`,
          form: {
            bld: "dbms/MDC/STAT/standard/MDCSTAT01501",
            locale: "ko_KR",
            mktId: MKT_ID[market],
            trdDd: basDd,
            share: "1",
            money: "1",
            csvxls_isNo: "false",
          },
        });
        const text = await res.text();
        if (!res.ok || text.trim() === "LOGOUT") throw new KrxPortalError(`KRX 시세 조회 실패 (${res.status} ${text.slice(0, 20)})`);
        const body = JSON.parse(text) as { OutBlock_1?: Record<string, unknown>[] };
        return (body.OutBlock_1 ?? []).map(
          (r): KrxDailyRow => ({
            market,
            code: String(r.ISU_SRT_CD ?? "").trim(),
            name: String(r.ISU_ABBRV ?? "").trim(),
            close: num(r.TDD_CLSPRC),
            change: num(r.CMPPREVDD_PRC),
            changePct: num(r.FLUC_RT),
            sector: String(r.SECT_TP_NM ?? "").trim(),
            tradeValue: num(r.ACC_TRDVAL),
            open: num(r.TDD_OPNPRC),
            high: num(r.TDD_HGPRC),
            low: num(r.TDD_LWPRC),
            volume: num(r.ACC_TRDVOL),
            mktcap: num(r.MKTCAP),
          })
        );
      })
    );
    const rows = results.flat().filter((r) => /^[0-9A-Z]{6}$/.test(r.code) && r.name && r.close > 0);
    // 휴장일·공개 전이면 거래대금이 전부 0
    return rows.some((r) => (r.tradeValue ?? 0) > 0) ? rows : [];
  }

  /** 하루치 개인·외국인·기관 × 코스피·코스닥을 종목별로 합친다. 휴장일이면 빈 배열 */
  async dailyFlows(basDd: string): Promise<FlowRow[]> {
    const rows = new Map<string, FlowRow>();
    const jobs = (["KOSPI", "KOSDAQ"] as const).flatMap((market) => INVESTORS.map((investor) => ({ market, investor })));
    const results = await Promise.all(jobs.map((j) => this.netBuying(j.market, j.investor, basDd)));
    jobs.forEach(({ market, investor }, i) => {
      for (const r of results[i]) {
        if (!r.code) continue;
        const key = `${market}:${r.code}`;
        const row = rows.get(key) ?? { market, code: r.code, name: r.name };
        row[investor] = r.flow;
        rows.set(key, row);
      }
    });
    return [...rows.values()];
  }
}
