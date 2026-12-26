// 지표 전환(OBV·MACD 마지막 화살표가 둘 다 ▲) Excel / PDF 내보내기 (브라우저 전용)
import type { KrxMarket } from "@/lib/krx/openapi";
import { TURN_HOT_PCT, type TurnLeg, type TurnRow } from "@/lib/krx/turns";
import { COLORS, Report, download, downloadDataset, dotDate, emptyRow, fmtEok, fmtNum, fmtSigned, groupRow, isoDate, type TableRow } from "./report";

const MARKETS: [KrxMarket, string][] = [["KOSPI", "코스피"], ["KOSDAQ", "코스닥"]];
const { UP, DOWN, MUTED } = COLORS;

export type TurnItem = { r: TurnRow; leg: TurnLeg };
type Meta = { basDd: string; /** 화면에서 고른 기간 (예: 2~3일째) */ period: string };

export const TURN_COLUMNS = ["기준일", "시장", "종목명", "종목코드", "현재가", "등락률(%)", "맞춰진 날", "며칠째", "맞춰진 날 등락률(%)", "맞춰진 뒤(%)", "OBV 전환일", "MACD 전환일", "거래대금(원)"];

/** 엑셀 한 줄씩: 코스피 → 코스닥, 각각 화면 순서(거래대금 큰 순) */
export const turnRows = (items: TurnItem[], basDd: string): (string | number | null)[][] =>
  MARKETS.flatMap(([m, label]) =>
    items
      .filter((x) => x.r.market === m)
      .map(({ r, leg }) => [isoDate(basDd), label, r.name, r.code, r.close, r.changePct, isoDate(leg.dd), leg.ago + 1, leg.pct, leg.since, isoDate(r.obv!.dd), isoDate(r.macd!.dd), r.tradeValue])
  );

export const exportTurnsExcel = (items: TurnItem[], meta: Meta, filename: string) => downloadDataset(TURN_COLUMNS, turnRows(items, meta.basDd), filename);

export async function exportTurnsPdf(items: TurnItem[], meta: Meta, filename: string) {
  const r = await Report.create({
    basDd: meta.basDd,
    runningTitle: "daddystock · 국장 지표 전환 리포트",
    eyebrow: "OBV · MACD BRIEFING",
    title: "국장 지표 전환 리포트",
    subtitle: `OBV와 MACD의 마지막 신호가 둘 다 상승 전환 · ${meta.period} · 거래대금 10억 이상`,
    footer: "국장 개별주 · 일별 종가 · 출처 KRX · 투자 참고용",
  });
  const of = (m: KrxMarket) => items.filter((x) => x.r.market === m);
  r.section("요약");
  r.tiles([
    { label: "전체", value: fmtNum(items.length) },
    { label: "코스피", value: fmtNum(of("KOSPI").length) },
    { label: "코스닥", value: fmtNum(of("KOSDAQ").length) },
  ]);
  r.note(`사라는 신호는 아니에요. 지난 3년, 맞춰진 날 ${TURN_HOT_PCT}% 넘게 오른 종목은 10거래일 뒤 시장 평균보다 1.4% 낮았어요`);
  r.gap(6);

  const signed = (v: number, digits = 1) => ({ content: `${fmtSigned(v, digits)}%`, styles: { textColor: v > 0 ? UP : v < 0 ? DOWN : MUTED } });
  const day = (dd: string) => dotDate(dd).slice(5);
  const body: TableRow[] = [];
  for (const [m, label] of MARKETS) {
    const rows = of(m);
    body.push(groupRow(label, rows.length, 10));
    if (!rows.length) body.push(emptyRow(10));
    for (const { r: s, leg } of rows) {
      body.push([s.name, s.code, fmtNum(s.close), signed(s.changePct), day(s.obv!.dd), day(s.macd!.dd), `${leg.ago + 1}일째`, signed(leg.pct), leg.ago ? signed(leg.since) : "-", fmtEok(s.tradeValue)]);
    }
  }
  r.section("지표 전환 종목", "거래대금 순 · 며칠째 = 둘 다 상승으로 맞춰진 날을 1일째로 센 거래일 · 당일 = 맞춰진 날 등락률");
  r.table({
    head: ["종목명", "종목코드", "현재가", "등락률", "OBV", "MACD", "며칠째", "당일", "맞춰진 뒤", "대금(억)"],
    aligns: "llrrrrrrrr",
    body,
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 34 }, 1: { textColor: MUTED } },
  });
  download(r.finish(), filename);
}
