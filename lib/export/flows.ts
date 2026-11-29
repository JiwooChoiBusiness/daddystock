// 연속 순매수·순매도 결과 Excel / PDF 내보내기 (브라우저 전용).
import type { KrxDailyRow, KrxMarket } from "@/lib/krx/openapi";
import { MAX_STREAK, MIN_STREAK } from "@/lib/krx/movers";
import { INVESTOR_LABEL, selectFlowStreaks, type FlowSnapshot, type Investor, type MarketFlows } from "@/lib/krx/flows";
import { COLORS, Report, download, downloadDataset, emptyRow, fmtEok, fmtNum, fmtSigned, groupRow, isoDate, type TableRow } from "./report";

const MARKET_LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };
const { UP, DOWN } = COLORS;

export interface FlowResult {
  investor: Investor;
  n: number;
  flows: MarketFlows[];
}

export function flowResultsFor(
  days: FlowSnapshot[],
  prices: KrxDailyRow[] | undefined,
  investors: Investor[],
  scope: number | "all"
): FlowResult[] {
  const ns =
    scope === "all"
      ? Array.from({ length: Math.min(MAX_STREAK, days.length) - MIN_STREAK + 1 }, (_, i) => MIN_STREAK + i)
      : [scope];
  return investors.flatMap((investor) => ns.map((n) => ({ investor, n, flows: selectFlowStreaks(days, investor, n, prices) })));
}

export async function exportFlowsExcel(results: FlowResult[], meta: { basDd: string }, filename: string) {
  const rows: (string | number | null)[][] = [];
  for (const { investor, n, flows } of results) {
    for (const m of flows) {
      for (const [dir, list] of [
        ["연속 순매수", m.buy],
        ["연속 순매도", m.sell],
      ] as const) {
        for (const r of list) {
          rows.push([
            isoDate(meta.basDd),
            INVESTOR_LABEL[investor],
            n,
            MARKET_LABEL[r.market],
            dir,
            r.name,
            r.code,
            r.close ?? null,
            r.changePct != null ? Number(r.changePct.toFixed(2)) : null,
            r.streakLength,
            r.lastValue,
            r.lastVolume,
            r.sumValue,
            r.sumVolume,
          ]);
        }
      }
    }
  }
  await downloadDataset(
    [
      "기준일",
      "투자자",
      "조건(연속일)",
      "시장",
      "구분",
      "종목명",
      "종목코드",
      "현재가",
      "등락률(%)",
      "연속일수",
      "전일 순매수금액(원)",
      "전일 순매수수량(주)",
      "누적 순매수금액(원)",
      "누적 순매수수량(주)",
    ],
    rows,
    filename
  );
}

export async function exportFlowsPdf(results: FlowResult[], meta: { basDd: string }, filename: string) {
  const investors = [...new Set(results.map((r) => r.investor))];
  const ns = [...new Set(results.map((r) => r.n))];
  const who = investors.length === 1 ? INVESTOR_LABEL[investors[0]] : "개인·외국인·기관";
  const range = ns.length === 1 ? `${ns[0]}일` : `${ns[0]}~${ns[ns.length - 1]}일`;
  const reportTitle = `${who} ${range} 연속 순매수·순매도`;
  const r = await Report.create({
    basDd: meta.basDd,
    runningTitle: `daddystock · 국장 ${reportTitle}`,
    eyebrow: "INVESTOR FLOW BRIEFING",
    title: `국장 ${reportTitle}`,
    subtitle: "코스피·코스닥 개별주 · 순매수 금액 기준 · 스팩 제외",
    footer: "국장 개별주 · 투자자별 순매수 · 출처 KRX · 투자 참고용",
  });

  // 요약: 투자자 × 일수별 건수
  r.section("요약");
  const count = (res: FlowResult, market: KrxMarket, side: "buy" | "sell") => res.flows.find((f) => f.market === market)?.[side].length ?? 0;
  if (results.length === 1) {
    const res = results[0];
    const kb = count(res, "KOSPI", "buy"),
      ks = count(res, "KOSPI", "sell"),
      qb = count(res, "KOSDAQ", "buy"),
      qs = count(res, "KOSDAQ", "sell");
    r.tiles([
      { label: "전체", value: fmtNum(kb + ks + qb + qs) },
      { label: "코스피 순매수", value: fmtNum(kb), color: UP },
      { label: "코스피 순매도", value: fmtNum(ks), color: DOWN },
      { label: "코스닥 순매수", value: fmtNum(qb), color: UP },
      { label: "코스닥 순매도", value: fmtNum(qs), color: DOWN },
    ]);
    r.ratioBar(`${INVESTOR_LABEL[res.investor]} 연속 순매수 대비 연속 순매도`, { label: "순매수", value: kb + qb, color: UP }, { label: "순매도", value: ks + qs, color: DOWN });
  } else {
    r.table({
      head: ["투자자", "조건", "코스피 순매수", "코스피 순매도", "코스닥 순매수", "코스닥 순매도", "합계"],
      aligns: "llrrrrr",
      body: results.map((res) => {
        const c = [count(res, "KOSPI", "buy"), count(res, "KOSPI", "sell"), count(res, "KOSDAQ", "buy"), count(res, "KOSDAQ", "sell")];
        return [INVESTOR_LABEL[res.investor], `${res.n}일 연속`, ...c.map(fmtNum), fmtNum(c.reduce((a, b) => a + b, 0))];
      }),
      columnStyles: { 0: { fontStyle: "bold" }, 2: { textColor: UP }, 3: { textColor: DOWN }, 4: { textColor: UP }, 5: { textColor: DOWN }, 6: { fontStyle: "bold" } },
    });
  }
  r.note("순매수 금액은 매수대금 − 매도대금 · 누적은 조건 일수 동안의 합계 · 금액 단위 억원");
  r.gap(6);

  // 투자자·일수별 상세
  for (const res of results) {
    for (const side of ["buy", "sell"] as const) {
      const word = side === "buy" ? "순매수" : "순매도";
      const color = side === "buy" ? UP : DOWN;
      const body: TableRow[] = [];
      for (const m of res.flows) {
        const list = m[side];
        body.push(groupRow(MARKET_LABEL[m.market], list.length, 8));
        if (list.length === 0) body.push(emptyRow(8));
        for (const s of list) {
          body.push([
            s.name,
            s.code,
            s.close != null ? fmtNum(s.close) : "-",
            s.changePct != null ? `${fmtSigned(s.changePct, 2)}%` : "-",
            `${s.streakLength}일`,
            fmtEok(s.lastValue, true),
            fmtEok(s.sumValue, true),
            fmtSigned(s.sumVolume),
          ]);
        }
      }
      r.section(
        `${INVESTOR_LABEL[res.investor]} ${res.n}일 연속 ${word}`,
        `${res.n}거래일 이상 연속 ${word} · 전일 ${word} 금액 순`
      );
      r.table({
        head: ["종목명", "종목코드", "현재가", "등락률", "연속", `전일 ${word}(억)`, `누적 ${word}(억)`, "누적 수량(주)"],
        aligns: "llrrcrrr",
        body,
        columnStyles: {
          0: { fontStyle: "bold", cellWidth: 40 },
          1: { textColor: COLORS.MUTED },
          5: { textColor: color, fontStyle: "bold" },
          6: { textColor: color },
        },
      });
      r.gap(6);
    }
  }

  download(r.finish(), filename);
}
