// 인플루언서·소식 (2026-12-14) — 유튜브 채널 새 영상 요약·언급 종목·언급 뒤 수익률, 시장 소식(구글 뉴스 RSS)·오늘 한 줄, 채널 요청.
// 2026-12-15 종목 중심으로 바꿈: '많이 나온 종목' → 뉴스 묶음 → 최근 영상. 좋게/안 좋게 판단은 뺌 (거의 다 '언급만'이라 뜻이 없었음)
// 말투는 지금 '가족끼리'(공개 배포 때 바꾸기로 함 — 메모 feed-public-tone)

/** 예전 데이터에만 있음 (2026-12-15 전 요약) — 화면엔 안 씀 */
export type Stance = "pos" | "neg" | "neu";

export interface FeedSource {
  id: string;
  name: string; // 화면 이름
  query: string; // 유튜브 채널 찾기용 검색어 (채널을 못 찾았을 때)
  channelId?: string; // 찾은 채널 (관리자가 고칠 수 있음)
  channelTitle?: string;
  uploads?: string; // 업로드 재생목록 id
  desc: string; // 한 줄 소개
  isDefault: boolean; // 기본 목록 (처음 보는 사람에게 보임)
  active: boolean;
  order: number;
  addedAt: number;
}

/** 언급 뒤 성과 (%) — 기준일 종가 대비. i* 는 같은 기간 그 종목 시장 지수 */
export interface MentionPerf {
  base: string; // 기준일 YYYYMMDD (언급을 보고 살 수 있었던 날 종가)
  at: string; // 마지막 계산일
  r1?: number;
  r5?: number;
  r20?: number;
  rNow?: number;
  i1?: number;
  i5?: number;
  i20?: number;
  iNow?: number;
}

export interface Mention {
  name: string; // AI가 뽑은 이름
  code?: string; // 우리 종목 코드 (못 찾으면 없음)
  market?: "KOSPI" | "KOSDAQ";
  stance?: Stance; // 예전 데이터만
  reason?: string; // 그 종목에 대해 무슨 얘기를 했는지 (짧게)
  perf?: MentionPerf;
}

export interface FeedItem {
  id: string; // 유튜브 영상 id
  sourceId: string;
  url: string;
  title: string;
  publishedAt: number;
  desc: string; // 설명 앞부분
  status: "pending" | "done" | "failed";
  tries?: number;
  summary?: string;
  short?: string; // AI가 다듬은 짧은 제목 (낚시 문구 뺌, 2026-12-15부터)
  mentions?: Mention[];
  summarizedAt?: number;
}

export interface NewsItem {
  id: string;
  title: string;
  url: string;
  press: string; // 언론사 주소에서 뽑은 이름
  publishedAt: number;
  desc: string;
  query: string;
}

export interface FeedRequest {
  id: string;
  at: number;
  who: { account: string; name: string };
  name: string;
  link?: string;
  memo?: string;
  status: "pending" | "added" | "held";
  doneAt?: number;
}

/** 채널별: 말한 종목이 그 뒤 어떻게 됐나 (5거래일 뒤, 같은 기간 지수와 비교) */
export interface SourceStats {
  n: number; // 언급 수 (우리 종목으로 찾은 것)
  n5: number; // 5거래일이 지난 언급 수
  up5: number; // 그중 5일 뒤 오른 수
  avg5: number; // 5일 뒤 평균 %
  idx5: number; // 같은 기간 지수 평균 %
  at: string;
}

/** 오늘 한 줄 + 같은 얘기끼리 묶은 뉴스 (AI, 새 뉴스·요약이 생기면 다시 만듦) */
export interface FeedDigest {
  at: number; // 만든 때
  basis: number; // 넣은 뉴스·요약 중 가장 새 것 — 이보다 새 게 생기면 다시 만듦
  headline: string;
  topics: { title: string; ids: string[] }[]; // ids = 뉴스 id
}

/** 기본 인플루언서 10명 — 예시 (2026-12-14). 채널은 유튜브 키를 넣은 뒤 검색어로 찾아 저장, 관리자 화면에서 고칠 수 있음 */
export const DEFAULT_SOURCES: Omit<FeedSource, "addedAt">[] = [
  { id: "3protv", name: "삼프로TV", query: "삼프로TV 경제의신과함께", desc: "시장 전반·전문가 인터뷰", isDefault: true, active: true, order: 1 },
  { id: "syuka", name: "슈카월드", query: "슈카월드", desc: "경제·시장 이슈 해설", isDefault: true, active: true, order: 2 },
  { id: "kimjakga", name: "김작가TV", query: "김작가TV", desc: "투자 전문가 인터뷰", isDefault: true, active: true, order: 3 },
  { id: "815money", name: "815머니톡", query: "815머니톡", desc: "시황·종목 인터뷰", isDefault: true, active: true, order: 4 },
  { id: "hyoseok", name: "이효석아카데미", query: "이효석아카데미", desc: "시황·거시경제", isDefault: true, active: true, order: 5 },
  { id: "jeoningu", name: "전인구경제연구소", query: "전인구경제연구소", desc: "경제·시장 전망", isDefault: true, active: true, order: 6 },
  { id: "gomhee", name: "박곰희TV", query: "박곰희TV", desc: "투자 방법·ETF", isDefault: true, active: true, order: 7 },
  { id: "yeomblee", name: "염승환(염블리)", query: "염승환 염블리 주식", desc: "국내 종목 이야기", isDefault: true, active: true, order: 8 },
  { id: "samsungpop", name: "삼성증권", query: "삼성증권 POP 유튜브", desc: "증권사 리서치", isDefault: true, active: true, order: 9 },
  { id: "chesley", name: "체슬리TV(박세익)", query: "체슬리TV 박세익", desc: "운용사 대표 시황", isDefault: true, active: true, order: 10 },
];

export const HOME_DEFAULT_COUNT = 5; // 처음엔 기본 목록 앞 5명만 홈에
export const MARKET_NEWS_QUERIES = ["코스피 증시", "코스닥 증시", "국내 증시 마감"];
