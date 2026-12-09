// 리포트 에이전트 (ai365 리포트 에이전트 v3 이식): 대화로 HTML 대시보드 한 장을 만들고 고친다.
// HTML 은 틀만 — 숫자는 화면 안 스크립트(DS 런타임)가 Source 데이터에서 계산한다. 새로고침 = 저장한 조회만 다시(AI 호출 없음).

export type Cell = string | number | null;

/** 데이터 한 묶음 = 데이터 도구 한 번 호출 결과의 표 하나 */
export interface Source {
  id: string; // s1, s2 …
  label: string;
  tool: string; // 다시 조회할 때 쓰는 도구 이름과 인자
  args: Record<string, unknown>;
  part: string; // 도구 결과 안의 어느 표인지 (새로고침 때 같은 표를 다시 고른다)
  columns: string[];
  rows: Cell[][];
  types: Record<string, "number" | "text">;
  fetchedAt: string; // ISO
  basDd?: string; // 데이터 기준일 (있으면)
}

export interface ReportState {
  title: string;
  html: string;
  summary: string;
  sources: Source[];
}

/** 버전·되돌리기가 남기는 모양 (데이터 제외 — Source 는 늘기만 해서 옛 HTML 도 지금 데이터로 그려진다) */
export interface Snap {
  title: string;
  html: string;
  summary: string;
}

export interface VersionMeta {
  n: number;
  label: string;
  at: number;
}

export interface TraceEntry {
  tool: string;
  label: string;
  group: string;
  ok: boolean;
  detail: string;
  say?: string;
  source?: string; // 데이터 조회 줄 → 데이터 탭의 그 Source
}

export interface ReportMessage {
  role: "user" | "agent";
  text: string;
  at: number;
  ver?: number; // 이 답 뒤의 최신 버전 번호
  trace?: TraceEntry[];
}

export interface ReportDoc {
  id: string;
  owner: string;
  state: ReportState;
  messages: ReportMessage[];
  versions: VersionMeta[];
  nextVer: number;
  created: number;
  updated: number;
  /** 홈에 게시한 버전 (계정별 홈 탭에 이 버전이 뜸) */
  publishedVer?: number | null;
  /** 워크스페이스 이름 (없으면 '전체'에만) */
  ws?: string;
  /** 다른 계정이 보내 준 복사본이면 원본 (다시 보내면 이 복사본을 갱신) */
  from?: { owner: string; id: string; name: string };
}

export interface ReportListItem {
  id: string;
  title: string;
  summary: string;
  updated: number;
  versions: number;
  ws?: string;
  published?: number | null;
}

/** 홈에 게시한 대시보드 (계정별, 최대 6개, 순서 바꿀 수 있음) */
export interface HomeItem {
  id: string;
  ver: number;
  title: string;
  summary?: string;
  updated?: number;
}
export const MAX_HOME = 6;

/** 보기 전용 (홈 탭 · 목록 썸네일) */
export interface ReportView {
  id: string;
  ver: number | null;
  title: string;
  summary: string;
  html: string;
  sources: Source[];
  latest: string | null;
}

/** 한 턴 진행 상황 (NDJSON 으로 화면에 흘린다) */
export type TurnEvent =
  | { type: "phase"; stage: "plan" | "data" | "html" | "check" | "fix" | "retry" }
  | { type: "tool"; entry: TraceEntry }
  | { type: "progress"; chars: number }
  | { type: "html_start"; mode: "doc" | "edit" }
  | { type: "html_delta"; text: string }
  | { type: "html_reset" }
  | { type: "done"; doc: ReportDoc; reply: string }
  | { type: "error"; message: string };

export const DEFAULT_TITLE = "새 대시보드";
export const MAX_HTML = 200_000;
export const MAX_SOURCES = 12;
export const MAX_ROWS = 2000;
export const MAX_VERSIONS = 20;
export const MAX_MESSAGES = 200;
