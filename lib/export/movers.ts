// 연속 상승·하락 결과 Excel / PDF 내보내기 (브라우저 전용).
// 라이브러리(exceljs, jspdf)와 한글 글꼴(Pretendard)은 버튼을 누를 때만 불러온다.
// - Excel: 서식 없는 데이터셋 한 장 (분석·가공용)
// - PDF: 일일 보고서 스타일 (lib/export/report.ts)
import type { KrxDailyRow, KrxMarket } from "@/lib/krx/openapi";
import { selectMovers, MAX_STREAK, MIN_STREAK, type MarketMovers } from "@/lib/krx/movers";
import {
  COLORS,
  Report,
  download,
  downloadDataset,
  emptyRow,
  fmtEok,
  fmtNum,
  fmtSigned,
  groupRow,
  isoDate,
  type TableRow,
} from "./report";

const MARKET_LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };
const { UP, DOWN } = COLORS;

export interface StreakResult {
  n: number;
  movers: MarketMovers[];
}

export function resultsFor(days: KrxDailyRow[][], scope: number | "all"): StreakResult[] {
  const ns =
    scope === "all"
      ? Array.from({ length: Math.min(MAX_STREAK, days.length) - MIN_STREAK + 1 }, (_, i) => MIN_STREAK + i)
      : [scope];
  return ns.map((n) => ({
    n,
    movers: selectMovers(days, { enabled: true, streakDays: n, markets: { KOSPI: true, KOSDAQ: true } }),
  }));
}

// ───────────────────────── Excel: 데이터셋 ─────────────────────────

export async function exportExcel(results: StreakResult[], meta: { basDd: string }, filename: string) {
  const rows: (string | number | null)[][] = [];
  for (const { n, movers } of results) {
    for (const m of movers) {
      for (const [dir, list] of [
        ["연속 상승", m.up],
        ["연속 하락", m.down],
      ] as const) {
        for (const r of list) {
          rows.push([
            isoDate(meta.basDd),
            n,
            MARKET_LABEL[r.market],
            dir,
            r.name,
            r.code,
            r.close,
            r.change,
            Number(r.changePct.toFixed(2)),
            r.streakLength,
            Number(r.streakPct.toFixed(2)),
            r.tradeValue ?? null,
          ]);
        }
      }
    }
  }
  await downloadDataset(
    ["기준일", "조건(연속일)", "시장", "구분", "종목명", "종목코드", "현재가", "등락", "등락률(%)", "연속일수", "누적등락률(%)", "거래대금(원)"],
    rows,
    filename
  );
}

// ───────────────────────── PDF: 보고서 ─────────────────────────

export async function exportPdf(results: StreakResult[], meta: { basDd: string }, filename: string) {
  const range = results.length === 1 ? `${results[0].n}일` : `${results[0].n}~${results[results.length - 1].n}일`;
  const reportTitle = `${range} 연속 상승·하락 리포트`;
  const r = await Report.create({
    basDd: meta.basDd,
    runningTitle: `daddystock · 국장 ${reportTitle}`,
    eyebrow: "DAILY MARKET BRIEFING",
    title: `국장 ${reportTitle}`,
    subtitle: "코스피·코스닥 개별주 · 정규장 종가 기준 · 스팩 제외",
    footer: "국장 개별주 · 정규장 종가 · 출처 KRX · 투자 참고용",
  });

  // 요약
  r.section("요약");
  const totals = results.map(({ n, movers }) => {
    const k = movers.find((m) => m.market === "KOSPI");
    const q = movers.find((m) => m.market === "KOSDAQ");
    return { n, kUp: k?.up.length ?? 0, kDown: k?.down.length ?? 0, qUp: q?.up.length ?? 0, qDown: q?.down.length ?? 0 };
  });
  if (results.length === 1) {
    const t = totals[0];
    r.tiles([
      { label: "전체", value: fmtNum(t.kUp + t.kDown + t.qUp + t.qDown) },
      { label: "코스피 상승", value: fmtNum(t.kUp), color: UP },
      { label: "코스피 하락", value: fmtNum(t.kDown), color: DOWN },
      { label: "코스닥 상승", value: fmtNum(t.qUp), color: UP },
      { label: "코스닥 하락", value: fmtNum(t.qDown), color: DOWN },
    ]);
    r.ratioBar(
      "연속 상승 대비 연속 하락",
      { label: "상승", value: t.kUp + t.qUp, color: UP },
      { label: "하락", value: t.kDown + t.qDown, color: DOWN }
    );
  } else {
    r.table({
      head: ["조건", "코스피 상승", "코스피 하락", "코스닥 상승", "코스닥 하락", "합계"],
      aligns: "lrrrrr",
      body: totals.map((t) => [
        `${t.n}일 연속`,
        fmtNum(t.kUp),
        fmtNum(t.kDown),
        fmtNum(t.qUp),
        fmtNum(t.qDown),
        fmtNum(t.kUp + t.kDown + t.qUp + t.qDown),
      ]),
      columnStyles: {
        0: { fontStyle: "bold" },
        1: { textColor: UP },
        2: { textColor: DOWN },
        3: { textColor: UP },
        4: { textColor: DOWN },
        5: { fontStyle: "bold" },
      },
    });
  }
  r.note("누적등락률은 연속 기간 등락률을 복리로 합산한 값 · 거래대금은 마지막 거래일 기준(억원)");
  r.gap(6);

  // 일수별 상세
  for (const { n, movers } of results) {
    for (const dir of ["up", "down"] as const) {
      const word = dir === "up" ? "상승" : "하락";
      const color = dir === "up" ? UP : DOWN;
      const body: TableRow[] = [];
      for (const m of movers) {
        const list = dir === "up" ? m.up : m.down;
        body.push(groupRow(MARKET_LABEL[m.market], list.length, 8));
        if (list.length === 0) body.push(emptyRow(8));
        for (const s of list) {
          body.push([
            s.name,
            s.code,
            fmtNum(s.close),
            fmtSigned(s.change),
            `${fmtSigned(s.changePct, 2)}%`,
            `${s.streakLength}일`,
            `${fmtSigned(s.streakPct, 1)}%`,
            fmtEok(s.tradeValue),
          ]);
        }
      }
      r.section(`${n}일 연속 ${word} 종목`, `정확히 ${n}거래일 연속 ${word} · 전일 등락률 순`);
      r.table({
        head: ["종목명", "종목코드", "현재가", "등락", "등락률", "연속", "누적등락률", "거래대금(억)"],
        aligns: "llrrrcrr",
        body,
        columnStyles: {
          0: { fontStyle: "bold", cellWidth: 46 },
          1: { textColor: COLORS.MUTED },
          3: { textColor: color },
          4: { textColor: color, fontStyle: "bold" },
          6: { textColor: color },
        },
      });
      r.gap(6);
    }
  }

  download(r.finish(), filename);
}
