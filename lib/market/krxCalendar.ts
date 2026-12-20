// 한국거래소(KRX) 휴장일 — 주말 외에 장이 열리지 않는 평일 목록.
// 매년 12월에 다음 해 목록을 추가해야 한다 (KRX 공지 또는 우주항공청 월력요항 기준).
// 2027년부터 제헌절·노동절이 관공서 공휴일로 지정됨 (대체공휴일 포함).
// 날짜 → 휴장 이름 (AI 답의 휴장일 안내에 씀, 2026-12-20)
const KRX_HOLIDAYS = new Map<string, string>([
  // 2025 — 1년치(260거래일) 기간 계산용
  ["2025-01-01", "신정"],
  ["2025-01-27", "임시공휴일"],
  ["2025-01-28", "설날 연휴"],
  ["2025-01-29", "설날"],
  ["2025-01-30", "설날 연휴"],
  ["2025-03-03", "삼일절 대체공휴일"],
  ["2025-05-01", "근로자의날"],
  ["2025-05-05", "어린이날·부처님오신날"],
  ["2025-05-06", "대체공휴일"],
  ["2025-06-03", "대통령선거"],
  ["2025-06-06", "현충일"],
  ["2025-08-15", "광복절"],
  ["2025-10-03", "개천절"],
  ["2025-10-06", "추석 연휴"],
  ["2025-10-07", "추석"],
  ["2025-10-08", "추석 연휴"],
  ["2025-10-09", "한글날"],
  ["2025-12-25", "성탄절"],
  ["2025-12-31", "연말 휴장"],
  // 2026 — 지난 날도 기간 계산(데이터 빠진 날 확인)에 쓰이므로 전부 둔다
  ["2026-01-01", "신정"],
  ["2026-02-16", "설날 연휴"],
  ["2026-02-17", "설날"],
  ["2026-02-18", "설날 연휴"],
  ["2026-03-02", "삼일절 대체공휴일"], // (3/1 일)
  ["2026-05-01", "근로자의날"],
  ["2026-05-05", "어린이날"],
  ["2026-05-25", "부처님오신날 대체공휴일"], // (5/24 일)
  ["2026-06-03", "전국동시지방선거"],
  ["2026-07-17", "제헌절"], // KRX 공식 API에 이날 시세가 없음(휴장)
  ["2026-08-17", "광복절 대체공휴일"], // (8/15 토)
  ["2026-09-24", "추석 연휴"],
  ["2026-09-25", "추석"],
  ["2026-10-05", "개천절 대체공휴일"], // (10/3 토)
  ["2026-10-09", "한글날"],
  ["2026-12-25", "성탄절"],
  ["2026-12-31", "연말 휴장"],
  // 2027
  ["2027-01-01", "신정"],
  ["2027-02-08", "설날 연휴"],
  ["2027-02-09", "설날 대체공휴일"],
  ["2027-03-01", "삼일절"],
  ["2027-05-03", "노동절 대체공휴일"], // (5/1 토)
  ["2027-05-05", "어린이날"],
  ["2027-05-13", "부처님오신날"],
  ["2027-07-19", "제헌절 대체공휴일"], // (7/17 토)
  ["2027-08-16", "광복절 대체공휴일"], // (8/15 일)
  ["2027-09-14", "추석 연휴"],
  ["2027-09-15", "추석"],
  ["2027-09-16", "추석 연휴"],
  ["2027-10-04", "개천절 대체공휴일"], // (10/3 일)
  ["2027-10-11", "한글날 대체공휴일"], // (10/9 토)
  ["2027-12-27", "성탄절 대체공휴일"], // (12/25 토)
  ["2027-12-31", "연말 휴장"],
]);

/** 목록에 등록된 마지막 해 — 이보다 뒤의 날짜는 휴장일을 모르는 상태 */
export const KRX_CALENDAR_LAST_YEAR = 2027;

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 주어진 시각의 한국 날짜 "YYYY-MM-DD" */
export function kstDateString(now: Date = new Date()): string {
  return new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export interface TradingDayResult {
  open: boolean;
  date: string; // KST "YYYY-MM-DD"
  reason?: "weekend" | "holiday";
  /** 휴장일 목록이 이 해를 아직 포함하지 않음 (평일이면 개장으로 간주) */
  calendarStale?: boolean;
}

function isOpenDate(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6 && !KRX_HOLIDAYS.has(date);
}

/** 오늘(KST) 이전의 개장일 n개 "YYYY-MM-DD", 오래된 날 → 최근 날 순서 — 휴장일 목록 기준 */
export function previousKrxTradingDays(n: number, now: Date = new Date()): string[] {
  const out: string[] = [];
  const d = new Date(`${kstDateString(now)}T00:00:00Z`);
  for (let i = 0; i < 60 && out.length < n; i++) {
    d.setUTCDate(d.getUTCDate() - 1);
    const s = d.toISOString().slice(0, 10);
    if (isOpenDate(s)) out.unshift(s);
  }
  return out;
}

/** from~to(둘 다 포함, "YYYY-MM-DD") 사이 개장일 수 — 휴장일 목록 기준 (저장 데이터 빠짐 확인용) */
export function countKrxTradingDays(from: string, to: string): number {
  let n = 0;
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end) {
    if (isOpenDate(d.toISOString().slice(0, 10))) n++;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return n;
}

/** 오늘(KST) 이전의 가장 최근 개장일 "YYYY-MM-DD" */
/** 주문 체결일 (모의 계좌): 개장일 09시 전이면 그날, 아니면 다음 개장일 — "YYYY-MM-DD" */
export function orderFillDate(now: Date = new Date()): string {
  const kst = new Date(now.getTime() + KST_OFFSET_MS);
  const today = kst.toISOString().slice(0, 10);
  if (isOpenDate(today) && kst.getUTCHours() < 9) return today;
  const d = new Date(`${today}T00:00:00Z`);
  for (let i = 0; i < 60; i++) {
    d.setUTCDate(d.getUTCDate() + 1);
    const s = d.toISOString().slice(0, 10);
    if (isOpenDate(s)) return s;
  }
  return today;
}

export function previousKrxTradingDay(now: Date = new Date()): string {
  return previousKrxTradingDays(1, now)[0];
}

/** "YYYY-MM-DD"가 개장일인지 — 휴장일 목록 기준 */
export const isKrxOpenDate = (date: string): boolean => isOpenDate(date);

/** "YYYY-MM-DD"가 휴장이면 이유("주말"·"성탄절" 등), 개장일이면 null */
export function krxClosedReason(date: string): string | null {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (day === 0 || day === 6) return "주말";
  return KRX_HOLIDAYS.get(date) ?? null;
}

/** date 당일 또는 그 이전의 가장 최근 개장일 "YYYY-MM-DD" */
export function krxOpenOnOrBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  for (let i = 0; i < 30; i++) {
    const s = d.toISOString().slice(0, 10);
    if (isOpenDate(s)) return s;
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return date;
}

/** base 개장일에서 거래일로 n일 전 "YYYY-MM-DD" (base 12/18(금), n 5 → 12/11(금)) */
export function krxTradingDaysBefore(base: string, n: number): string {
  const d = new Date(`${base}T00:00:00Z`);
  let left = n;
  for (let i = 0; i < 400 && left > 0; i++) {
    d.setUTCDate(d.getUTCDate() - 1);
    if (isOpenDate(d.toISOString().slice(0, 10))) left--;
  }
  return d.toISOString().slice(0, 10);
}

export function krxTradingDay(now: Date = new Date()): TradingDayResult {
  const date = kstDateString(now);
  const day = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0=일 ... 6=토
  if (day === 0 || day === 6) return { open: false, date, reason: "weekend" };
  if (KRX_HOLIDAYS.has(date)) return { open: false, date, reason: "holiday" };
  const year = Number(date.slice(0, 4));
  return { open: true, date, ...(year > KRX_CALENDAR_LAST_YEAR ? { calendarStale: true } : {}) };
}
