// 반등 패턴(큰 하락 → 작은 하락 → 1일째 시가 위 상승, 전일 대비 등락률 기준) Excel / PDF 내보내기 (브라우저 전용)
import type { KrxMarket } from "@/lib/krx/openapi";
import type { MarketPatterns } from "@/lib/krx/patterns";
import { COLORS, Report, download, downloadDataset, dotDate, emptyRow, fmtEok, fmtNum, fmtSigned, groupRow, isoDate, type TableRow } from "./report";

const MARKET_LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };
const { UP, DOWN } = COLORS;
const p2 = (v: number) => Number(v.toFixed(2));

export async function exportPatternsExcel(patterns: MarketPatterns[], meta: { basDd: string; bigBody: number }, filename: string) {
  const rows: (string | number | null)[][] = [];
  for (const m of patterns) {
    for (const r of m.rows) {
      const cs = r.candles.flatMap((c) => [isoDate(c.basDd), c.open, c.high, c.low, c.close, p2(c.changePct)]);
      rows.push([isoDate(meta.basDd), meta.bigBody, MARKET_LABEL[r.market], r.name, r.code, r.close, p2(r.changePct), p2(r.recoverPct), ...cs, r.tradeValue ?? null]);
    }
  }
  const day = (n: number) => [`${n}일째 날짜`, `${n}일째 시가`, `${n}일째 고가`, `${n}일째 저가`, `${n}일째 종가`, `${n}일째 등락률(%)`];
  await downloadDataset(
    ["기준일", "첫날 하락 기준(%)", "시장", "종목명", "종목코드", "현재가", "등락률(%)", "첫날 시가 대비(%)", ...day(1), ...day(2), ...day(3), "거래대금(원)"],
    rows,
    filename
  );
}

export async function exportPatternsPdf(patterns: MarketPatterns[], meta: { basDd: string; bigBody: number }, filename: string) {
  const r = await Report.create({
    basDd: meta.basDd,
    runningTitle: "daddystock · 국장 반등 패턴 리포트",
    eyebrow: "CANDLE PATTERN BRIEFING",
    title: "국장 반등 패턴 리포트",
    subtitle: `큰 하락(-${meta.bigBody}% 이상) → 작은 하락 → 1일째 시가 위 상승 · 전일 대비 등락률 기준`,
    footer: "국장 개별주 · 일봉(시가·종가) · 출처 KRX · 투자 참고용",
  });

  const k = patterns.find((m) => m.market === "KOSPI")?.rows.length ?? 0;
  const q = patterns.find((m) => m.market === "KOSDAQ")?.rows.length ?? 0;
  const dates = patterns.flatMap((m) => m.rows)[0]?.candles.map((c) => dotDate(c.basDd).slice(5)) ?? [];

  r.section("요약");
  r.tiles([
    { label: "전체", value: fmtNum(k + q) },
    { label: "코스피", value: fmtNum(k) },
    { label: "코스닥", value: fmtNum(q) },
  ]);
  r.note(
    `① 전일 대비 -${meta.bigBody}% 이상 하락 · ② 하락폭이 ①보다 작은 하락 · ③ 상승하며 종가가 ①의 시가보다 위` +
      (dates.length ? ` (${dates.join(" → ")})` : "")
  );
  r.gap(6);

  const body: TableRow[] = [];
  for (const m of patterns) {
    body.push(groupRow(MARKET_LABEL[m.market], m.rows.length, 8));
    if (m.rows.length === 0) body.push(emptyRow(8));
    for (const s of m.rows) {
      const [c1, c2, c3] = s.candles;
      body.push([
        s.name,
        s.code,
        fmtNum(s.close),
        `${fmtSigned(s.changePct, 2)}%`,
        { content: `${fmtSigned(c1.changePct, 1)}%`, styles: { textColor: DOWN } },
        { content: `${fmtSigned(c2.changePct, 1)}%`, styles: { textColor: DOWN } },
        { content: `${fmtSigned(c3.changePct, 1)}%`, styles: { textColor: UP } },
        `${fmtSigned(s.recoverPct, 1)}%`,
      ]);
    }
  }
  r.section("반등 패턴 종목", "전일 등락률 순 · ①②③ = 각 날 전일 대비 등락률");
  r.table({
    head: ["종목명", "종목코드", "현재가", "등락률", "① 하락", "② 하락", "③ 상승", "첫날 시가 대비"],
    aligns: "llrrrrrr",
    body,
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 42 }, 1: { textColor: COLORS.MUTED }, 3: { textColor: UP, fontStyle: "bold" }, 7: { fontStyle: "bold" } },
  });
  r.note(`거래대금 상위: ${patterns.flatMap((m) => m.rows).sort((a, b) => (b.tradeValue ?? 0) - (a.tradeValue ?? 0)).slice(0, 3).map((s) => `${s.name} ${fmtEok(s.tradeValue)}억`).join(" · ") || "-"}`);

  download(r.finish(), filename);
}
