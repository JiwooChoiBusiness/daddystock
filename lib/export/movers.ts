// 연속 상승·하락 결과 Excel / PDF 내보내기 (브라우저 전용).
// 라이브러리(exceljs, jspdf)와 한글 글꼴(Pretendard)은 버튼을 누를 때만 불러온다.
// - Excel: 서식 없는 데이터셋 한 장 (분석·가공용)
// - PDF: 일일 보고서 스타일 (네이비 포인트, KPI 카드, 그룹 행이 있는 표)
import type { KrxDailyRow, KrxMarket } from "@/lib/krx/openapi";
import { selectMovers, MAX_STREAK, MIN_STREAK, type MarketMovers, type StreakRow } from "@/lib/krx/movers";

const MARKET_LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };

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

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const isoDate = (dd: string) => `${dd.slice(0, 4)}-${dd.slice(4, 6)}-${dd.slice(6, 8)}`;
const dotDate = (dd: string) => `${dd.slice(0, 4)}.${dd.slice(4, 6)}.${dd.slice(6, 8)}`;
const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
const dotDateWithDay = (dd: string) =>
  `${dotDate(dd)} (${WEEKDAY[new Date(`${isoDate(dd)}T00:00:00Z`).getUTCDay()]})`;

// ───────────────────────── Excel: 데이터셋 ─────────────────────────

const DATASET_COLUMNS = [
  "기준일",
  "조건(연속일)",
  "시장",
  "구분",
  "종목명",
  "종목코드",
  "현재가",
  "등락",
  "등락률(%)",
  "연속일수",
  "누적등락률(%)",
  "거래대금(원)",
];

export async function exportExcel(results: StreakResult[], meta: { basDd: string }, filename: string) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("data");
  ws.addRow(DATASET_COLUMNS);
  for (const { n, movers } of results) {
    for (const m of movers) {
      for (const [dir, list] of [
        ["연속 상승", m.up],
        ["연속 하락", m.down],
      ] as const) {
        for (const r of list) {
          ws.addRow([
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
  // 글꼴만 Pretendard로 지정 (서식 없는 데이터셋). 미설치 기기에선 기본 글꼴로 대체 표시.
  ws.eachRow((row) => row.eachCell((cell) => (cell.font = { name: "Pretendard" })));
  const buf = await wb.xlsx.writeBuffer();
  download(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
}

// ───────────────────────── PDF: 보고서 스타일 ─────────────────────────

type RGB = [number, number, number];
const NAVY: RGB = [31, 42, 68];
const SLATE: RGB = [107, 122, 153];
const MUTED: RGB = [107, 114, 128];
const RULE: RGB = [213, 218, 227];
const HEAD_BG: RGB = [234, 240, 247];
const GROUP_BG: RGB = [244, 246, 250];
const TILE_BG: RGB = [243, 245, 248];
const COUNT_BLUE: RGB = [59, 91, 169];
const UP: RGB = [214, 51, 64];
const DOWN: RGB = [37, 99, 235];

let fontCache: { regular: string; bold: string } | null = null;

async function loadFontBase64(path: string): Promise<string> {
  const buf = new Uint8Array(await (await fetch(path)).arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) binary += String.fromCharCode(...buf.subarray(i, i + chunk));
  return btoa(binary);
}

const fmtNum = (v: number) => v.toLocaleString("ko-KR");
const fmtSigned = (v: number, digits?: number) =>
  `${v > 0 ? "+" : v < 0 ? "-" : ""}${digits != null ? Math.abs(v).toFixed(digits) : fmtNum(Math.abs(v))}`;
const fmtEok = (won?: number) => (won ? fmtNum(Math.round(won / 1e8)) : "-");

export async function exportPdf(results: StreakResult[], meta: { basDd: string }, filename: string) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  fontCache ??= {
    regular: await loadFontBase64("/fonts/Pretendard-Regular.ttf"),
    bold: await loadFontBase64("/fonts/Pretendard-Bold.ttf"),
  };

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  doc.addFileToVFS("Pretendard-Regular.ttf", fontCache.regular);
  doc.addFont("Pretendard-Regular.ttf", "Pretendard", "normal");
  doc.addFileToVFS("Pretendard-Bold.ttf", fontCache.bold);
  doc.addFont("Pretendard-Bold.ttf", "Pretendard", "bold");

  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 16; // 좌우 여백
  const CW = W - M * 2;
  const reportTitle =
    results.length === 1 ? `${results[0].n}일 연속 상승·하락 리포트` : `${results[0].n}~${results[results.length - 1].n}일 연속 상승·하락 리포트`;

  const font = (weight: "normal" | "bold", size: number, color: RGB = NAVY) => {
    doc.setFont("Pretendard", weight);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };

  // 페이지 머리말·꼬리말 (모든 페이지 — 마지막에 일괄로 쪽수와 함께)
  const decorate = () => {
    const total = doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      font("normal", 7.5, SLATE);
      doc.text(`daddystock · 국장 ${reportTitle}`, M, 10);
      doc.text(dotDate(meta.basDd), W - M, 10, { align: "right" });
      doc.setDrawColor(...RULE);
      doc.setLineWidth(0.2);
      doc.line(M, 12.5, W - M, 12.5);
      doc.line(M, H - 12, W - M, H - 12);
      font("normal", 7.5, SLATE);
      doc.text("국장 개별주 · 정규장 종가 · 출처 KRX · 투자 참고용", M, H - 7.5);
      doc.text(`${p} / ${total}`, W - M, H - 7.5, { align: "right" });
    }
  };

  // 표지 블록 (영문 소제목 + 큰 제목 + 부제 + 굵은 구분선) → 다음 y 반환
  const coverBlock = (eyebrow: string, title: string, subtitle: string, y: number) => {
    font("bold", 7.5, SLATE);
    doc.setCharSpace(1.2);
    doc.text(eyebrow, M, y);
    doc.setCharSpace(0);
    font("bold", 22);
    doc.text(title, M, y + 11);
    font("normal", 8.5, MUTED);
    doc.text(subtitle, M, y + 18.5);
    doc.text(`기준일 ${dotDateWithDay(meta.basDd)}`, W - M, y + 18.5, { align: "right" });
    doc.setDrawColor(...NAVY);
    doc.setLineWidth(0.8);
    doc.line(M, y + 22, W - M, y + 22);
    return y + 32;
  };

  // 섹션 제목 (네이비 숫자 배지 + 제목 + 오른쪽 기준일 + 얇은 구분선) → 다음 y 반환
  const sectionTitle = (num: number, title: string, y: number) => {
    doc.setFillColor(...NAVY);
    doc.roundedRect(M, y - 4.6, 6, 6, 0.8, 0.8, "F");
    font("bold", 8, [255, 255, 255]);
    doc.text(String(num), M + 3, y - 0.5, { align: "center" });
    font("bold", 13);
    doc.text(title, M + 9, y);
    font("normal", 7.5, MUTED);
    doc.text(`${dotDate(meta.basDd)} 기준`, W - M, y, { align: "right" });
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.2);
    doc.line(M, y + 3.5, W - M, y + 3.5);
    return y + 9;
  };

  // KPI 타일 한 줄
  const tiles = (items: { label: string; value: string; color?: RGB }[], y: number) => {
    const gap = 3;
    const tw = (CW - gap * (items.length - 1)) / items.length;
    items.forEach((it, i) => {
      const x = M + i * (tw + gap);
      doc.setFillColor(...TILE_BG);
      doc.roundedRect(x, y, tw, 17, 1.5, 1.5, "F");
      font("normal", 7.5, MUTED);
      doc.text(it.label, x + 3.5, y + 5.5);
      font("bold", 14, it.color ?? NAVY);
      doc.text(it.value, x + 3.5, y + 13.5);
    });
    return y + 21;
  };

  // 상승/하락 비율 막대
  const ratioBar = (up: number, down: number, y: number) => {
    const total = up + down || 1;
    const upW = (CW * up) / total;
    font("bold", 8.5);
    doc.text("연속 상승 대비 연속 하락", M, y);
    font("bold", 8.5);
    doc.text(`상승 ${fmtNum(up)} (${Math.round((up / total) * 100)}%) · 하락 ${fmtNum(down)} (${Math.round((down / total) * 100)}%)`, W - M, y, { align: "right" });
    doc.setFillColor(...UP);
    doc.rect(M, y + 2.5, upW, 5, "F");
    doc.setFillColor(...DOWN);
    doc.rect(M + upW, y + 2.5, CW - upW, 5, "F");
    return y + 13;
  };

  // ── 1쪽: 표지 + 요약 ──
  let y = coverBlock("DAILY MARKET BRIEFING", `국장 ${reportTitle}`, "코스피·코스닥 개별주 · 정규장 종가 기준 · 스팩 제외", 22);

  y = sectionTitle(1, "요약", y);
  const totals = results.map(({ n, movers }) => {
    const k = movers.find((m) => m.market === "KOSPI");
    const q = movers.find((m) => m.market === "KOSDAQ");
    return { n, kUp: k?.up.length ?? 0, kDown: k?.down.length ?? 0, qUp: q?.up.length ?? 0, qDown: q?.down.length ?? 0 };
  });

  if (results.length === 1) {
    const t = totals[0];
    y = tiles(
      [
        { label: "전체", value: fmtNum(t.kUp + t.kDown + t.qUp + t.qDown) },
        { label: "코스피 상승", value: fmtNum(t.kUp), color: UP },
        { label: "코스피 하락", value: fmtNum(t.kDown), color: DOWN },
        { label: "코스닥 상승", value: fmtNum(t.qUp), color: UP },
        { label: "코스닥 하락", value: fmtNum(t.qDown), color: DOWN },
      ],
      y
    );
    y = ratioBar(t.kUp + t.qUp, t.kDown + t.qDown, y + 3);
  } else {
    autoTable(doc, {
      startY: y,
      head: [headRow(["조건", "코스피 상승", "코스피 하락", "코스닥 상승", "코스닥 하락", "합계"], "lrrrrr")],
      body: totals.map((t) => [
        `${t.n}일 연속`,
        fmtNum(t.kUp),
        fmtNum(t.kDown),
        fmtNum(t.qUp),
        fmtNum(t.qDown),
        fmtNum(t.kUp + t.kDown + t.qUp + t.qDown),
      ]),
      ...tableStyle(),
      columnStyles: {
        0: { fontStyle: "bold" },
        1: { halign: "right", textColor: UP },
        2: { halign: "right", textColor: DOWN },
        3: { halign: "right", textColor: UP },
        4: { halign: "right", textColor: DOWN },
        5: { halign: "right", fontStyle: "bold" },
      },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  }
  font("normal", 7.5, MUTED);
  doc.text("누적등락률은 연속 기간 등락률을 복리로 합산한 값 · 거래대금은 마지막 거래일 기준(억원)", M, y);

  // ── 일수별 상세 ──
  // 섹션은 이어서 흐르게 배치하고, 남은 공간이 적을 때만 다음 쪽으로 넘긴다.
  let section = 2;
  let cursor = y + 12;
  for (const { n, movers } of results) {
    for (const dir of ["up", "down"] as const) {
      if (cursor > H - 60) {
        doc.addPage();
        cursor = 26;
      }
      let py = sectionTitle(section++, `${n}일 연속 ${dir === "up" ? "상승" : "하락"} 종목`, cursor);
      font("normal", 7.5, MUTED);
      doc.text(`${n}거래일 이상 연속 ${dir === "up" ? "상승" : "하락"} · 전일 등락률 순`, M, py);
      py += 3.5;
      const color = dir === "up" ? UP : DOWN;

      type Body = (string | { content: string; colSpan?: number; styles?: object })[];
      const body: Body[] = [];
      for (const m of movers) {
        const list = dir === "up" ? m.up : m.down;
        body.push([
          { content: `■  ${MARKET_LABEL[m.market]}`, colSpan: 7, styles: { fillColor: GROUP_BG, fontStyle: "bold", textColor: NAVY } },
          { content: `${fmtNum(list.length)}건`, styles: { fillColor: GROUP_BG, fontStyle: "bold", textColor: COUNT_BLUE, halign: "right" } },
        ]);
        if (list.length === 0) {
          body.push([{ content: "해당 종목 없음", colSpan: 8, styles: { textColor: MUTED, halign: "center" } }]);
        }
        for (const r of list as StreakRow[]) {
          body.push([
            r.name,
            r.code,
            fmtNum(r.close),
            fmtSigned(r.change),
            `${fmtSigned(r.changePct, 2)}%`,
            `${r.streakLength}일`,
            `${fmtSigned(r.streakPct, 1)}%`,
            fmtEok(r.tradeValue),
          ]);
        }
      }

      autoTable(doc, {
        startY: py,
        head: [headRow(["종목명", "종목코드", "현재가", "등락", "등락률", "연속", "누적등락률", "거래대금(억)"], "llrrrcrr")],
        body: body as never,
        ...tableStyle(),
        columnStyles: {
          0: { fontStyle: "bold", cellWidth: 46 },
          1: { textColor: MUTED },
          2: { halign: "right" },
          3: { halign: "right", textColor: color },
          4: { halign: "right", textColor: color, fontStyle: "bold" },
          5: { halign: "center" },
          6: { halign: "right", textColor: color },
          7: { halign: "right" },
        },
      });
      cursor = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 14;
    }
  }

  decorate();
  download(doc.output("blob"), filename);

  // 머리글 칸도 값과 같은 방향으로 정렬 (l/r/c)
  function headRow(labels: string[], aligns: string) {
    const map = { l: "left", r: "right", c: "center" } as const;
    return labels.map((content, i) => ({ content, styles: { halign: map[aligns[i] as "l" | "r" | "c"] } }));
  }

  function tableStyle() {
    return {
      margin: { left: M, right: M, top: 18, bottom: 16 },
      theme: "plain" as const,
      styles: { font: "Pretendard", fontStyle: "normal" as const, fontSize: 8, cellPadding: { top: 1.8, bottom: 1.8, left: 2.5, right: 2.5 }, textColor: NAVY, lineColor: RULE },
      headStyles: { font: "Pretendard", fontStyle: "bold" as const, fillColor: HEAD_BG, textColor: NAVY, fontSize: 8 },
      bodyStyles: { lineWidth: { bottom: 0.15 } },
    };
  }
}
