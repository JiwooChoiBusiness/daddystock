// 일일 보고서 스타일 PDF 빌더 (브라우저 전용) — 연속 상승·하락 / 연속 순매수·순매도 내보내기가 공유.
// A4 세로 · Pretendard 내장 · 네이비 포인트 · 번호 섹션 · KPI 카드 · 그룹 행이 있는 표 · 머리말/꼬리말 쪽수.
import type { jsPDF as JsPDF } from "jspdf";

export type RGB = [number, number, number];
export const COLORS = {
  NAVY: [31, 42, 68] as RGB,
  SLATE: [107, 122, 153] as RGB,
  MUTED: [107, 114, 128] as RGB,
  RULE: [213, 218, 227] as RGB,
  HEAD_BG: [234, 240, 247] as RGB,
  GROUP_BG: [244, 246, 250] as RGB,
  TILE_BG: [243, 245, 248] as RGB,
  COUNT_BLUE: [59, 91, 169] as RGB,
  UP: [214, 51, 64] as RGB,
  DOWN: [37, 99, 235] as RGB,
};
const { NAVY, SLATE, MUTED, RULE, HEAD_BG, GROUP_BG, TILE_BG, COUNT_BLUE } = COLORS;

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const isoDate = (dd: string) => `${dd.slice(0, 4)}-${dd.slice(4, 6)}-${dd.slice(6, 8)}`;
export const dotDate = (dd: string) => `${dd.slice(0, 4)}.${dd.slice(4, 6)}.${dd.slice(6, 8)}`;
const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
const dotDateWithDay = (dd: string) => `${dotDate(dd)} (${WEEKDAY[new Date(`${isoDate(dd)}T00:00:00Z`).getUTCDay()]})`;

export const fmtNum = (v: number) => v.toLocaleString("ko-KR");
export const fmtSigned = (v: number, digits?: number) =>
  `${v > 0 ? "+" : v < 0 ? "-" : ""}${digits != null ? Math.abs(v).toFixed(digits) : fmtNum(Math.abs(v))}`;
/** 원 → 억원 (부호 포함 여부 선택) */
export const fmtEok = (won: number | undefined, signed = false) => {
  if (won == null || !Number.isFinite(won) || won === 0) return "-";
  const eok = Math.round(won / 1e8);
  return signed ? fmtSigned(eok) : fmtNum(eok);
};

// 엑셀 데이터셋 (서식 없는 한 장)
export async function downloadDataset(columns: string[], rows: (string | number | null)[][], filename: string) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("data");
  ws.addRow(columns);
  for (const r of rows) ws.addRow(r);
  // 글꼴만 Pretendard로 지정. 미설치 기기에선 기본 글꼴로 대체 표시.
  ws.eachRow((row) => row.eachCell((cell) => (cell.font = { name: "Pretendard" })));
  const buf = await wb.xlsx.writeBuffer();
  download(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
}

let fontCache: { regular: string; bold: string } | null = null;

async function loadFontBase64(path: string): Promise<string> {
  const buf = new Uint8Array(await (await fetch(path)).arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) binary += String.fromCharCode(...buf.subarray(i, i + chunk));
  return btoa(binary);
}

type Cell = string | { content: string; colSpan?: number; styles?: object };
export type TableRow = Cell[];
type AutoTable = (typeof import("jspdf-autotable"))["autoTable"];

export interface ReportMeta {
  basDd: string;
  /** 머리말 왼쪽 */
  runningTitle: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  /** 꼬리말 왼쪽 */
  footer: string;
}

/** 그룹 행 (■ 코스피 … N건) */
export function groupRow(label: string, count: number, colSpan: number): TableRow {
  return [
    { content: `■  ${label}`, colSpan: colSpan - 1, styles: { fillColor: GROUP_BG, fontStyle: "bold", textColor: NAVY } },
    { content: `${fmtNum(count)}건`, styles: { fillColor: GROUP_BG, fontStyle: "bold", textColor: COUNT_BLUE, halign: "right" } },
  ];
}

export function emptyRow(colSpan: number, text = "해당 종목 없음"): TableRow {
  return [{ content: text, colSpan, styles: { textColor: MUTED, halign: "center" } }];
}

export class Report {
  private sectionNo = 1;
  y: number;
  readonly W: number;
  readonly H: number;
  readonly M = 16;
  readonly CW: number;

  private constructor(
    readonly doc: JsPDF,
    private autoTable: AutoTable,
    private meta: ReportMeta
  ) {
    this.W = doc.internal.pageSize.getWidth();
    this.H = doc.internal.pageSize.getHeight();
    this.CW = this.W - this.M * 2;
    this.y = this.cover();
  }

  static async create(meta: ReportMeta): Promise<Report> {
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
    return new Report(doc, autoTable, meta);
  }

  font(weight: "normal" | "bold", size: number, color: RGB = NAVY) {
    this.doc.setFont("Pretendard", weight);
    this.doc.setFontSize(size);
    this.doc.setTextColor(...color);
  }

  // 표지 블록 (영문 소제목 + 큰 제목 + 부제 + 굵은 구분선)
  private cover(): number {
    const { doc, M, W, meta } = this;
    const y = 22;
    this.font("bold", 7.5, SLATE);
    doc.setCharSpace(1.2);
    doc.text(meta.eyebrow, M, y);
    doc.setCharSpace(0);
    this.font("bold", 22);
    doc.text(meta.title, M, y + 11);
    this.font("normal", 8.5, MUTED);
    doc.text(meta.subtitle, M, y + 18.5);
    doc.text(`기준일 ${dotDateWithDay(meta.basDd)}`, W - M, y + 18.5, { align: "right" });
    doc.setDrawColor(...NAVY);
    doc.setLineWidth(0.8);
    doc.line(M, y + 22, W - M, y + 22);
    return y + 32;
  }

  /** 번호 섹션 제목. 남은 공간이 적으면 다음 쪽에서 시작 */
  section(title: string, subtitle?: string) {
    const { doc, M, W } = this;
    if (this.y > this.H - 60) {
      doc.addPage();
      this.y = 26;
    }
    const y = this.y;
    doc.setFillColor(...NAVY);
    doc.roundedRect(M, y - 4.6, 6, 6, 0.8, 0.8, "F");
    this.font("bold", 8, [255, 255, 255]);
    doc.text(String(this.sectionNo++), M + 3, y - 0.5, { align: "center" });
    this.font("bold", 13);
    doc.text(title, M + 9, y);
    this.font("normal", 7.5, MUTED);
    doc.text(`${dotDate(this.meta.basDd)} 기준`, W - M, y, { align: "right" });
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.2);
    doc.line(M, y + 3.5, W - M, y + 3.5);
    this.y = y + 9;
    if (subtitle) {
      this.note(subtitle);
      this.y -= 2.5;
    }
  }

  note(text: string) {
    this.font("normal", 7.5, MUTED);
    this.doc.text(text, this.M, this.y);
    this.y += 6;
  }

  /** KPI 카드 한 줄 */
  tiles(items: { label: string; value: string; color?: RGB }[]) {
    const { doc, M, CW } = this;
    const gap = 3;
    const tw = (CW - gap * (items.length - 1)) / items.length;
    items.forEach((it, i) => {
      const x = M + i * (tw + gap);
      doc.setFillColor(...TILE_BG);
      doc.roundedRect(x, this.y, tw, 17, 1.5, 1.5, "F");
      this.font("normal", 7.5, MUTED);
      doc.text(it.label, x + 3.5, this.y + 5.5);
      this.font("bold", 14, it.color ?? NAVY);
      doc.text(it.value, x + 3.5, this.y + 13.5);
    });
    this.y += 24;
  }

  /** 두 값의 비율 막대 */
  ratioBar(title: string, a: { label: string; value: number; color: RGB }, b: { label: string; value: number; color: RGB }) {
    const { doc, M, W, CW } = this;
    const total = a.value + b.value || 1;
    const aw = (CW * a.value) / total;
    const pct = (v: number) => Math.round((v / total) * 100);
    this.font("bold", 8.5);
    doc.text(title, M, this.y);
    doc.text(`${a.label} ${fmtNum(a.value)} (${pct(a.value)}%) · ${b.label} ${fmtNum(b.value)} (${pct(b.value)}%)`, W - M, this.y, {
      align: "right",
    });
    doc.setFillColor(...a.color);
    doc.rect(M, this.y + 2.5, aw, 5, "F");
    doc.setFillColor(...b.color);
    doc.rect(M + aw, this.y + 2.5, CW - aw, 5, "F");
    this.y += 14;
  }

  /** 표. aligns: 열마다 l/r/c (머리글도 값과 같은 방향) */
  table(opts: { head: string[]; aligns: string; body: TableRow[]; columnStyles?: Record<number, object> }) {
    const map = { l: "left", r: "right", c: "center" } as const;
    const align = (i: number) => map[(opts.aligns[i] ?? "l") as "l" | "r" | "c"];
    const columnStyles: Record<number, object> = {};
    opts.head.forEach((_, i) => (columnStyles[i] = { halign: align(i), ...opts.columnStyles?.[i] }));
    this.autoTable(this.doc, {
      startY: this.y,
      head: [opts.head.map((content, i) => ({ content, styles: { halign: align(i) } }))],
      body: opts.body as never,
      margin: { left: this.M, right: this.M, top: 18, bottom: 16 },
      theme: "plain",
      styles: {
        font: "Pretendard",
        fontStyle: "normal",
        fontSize: 8,
        cellPadding: { top: 1.8, bottom: 1.8, left: 2.5, right: 2.5 },
        textColor: NAVY,
        lineColor: RULE,
      },
      headStyles: { font: "Pretendard", fontStyle: "bold", fillColor: HEAD_BG, textColor: NAVY, fontSize: 8 },
      bodyStyles: { lineWidth: { bottom: 0.15 } },
      columnStyles,
    });
    this.y = (this.doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  }

  gap(mm: number) {
    this.y += mm;
  }

  /** 머리말·꼬리말(쪽수)을 모든 쪽에 그리고 Blob 반환 */
  finish(): Blob {
    const { doc, M, W, H, meta } = this;
    const total = doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      this.font("normal", 7.5, SLATE);
      doc.text(meta.runningTitle, M, 10);
      doc.text(dotDate(meta.basDd), W - M, 10, { align: "right" });
      doc.setDrawColor(...RULE);
      doc.setLineWidth(0.2);
      doc.line(M, 12.5, W - M, 12.5);
      doc.line(M, H - 12, W - M, H - 12);
      doc.text(meta.footer, M, H - 7.5);
      doc.text(`${p} / ${total}`, W - M, H - 7.5, { align: "right" });
    }
    return doc.output("blob");
  }
}
