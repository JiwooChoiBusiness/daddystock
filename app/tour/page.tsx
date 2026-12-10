// 소개 페이지 (로그인 없이 열림) — 포트폴리오에서 거는 링크. 실제 서비스는 가족 계정 전용이라 화면 캡처와 설계를 보여 준다
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Daddy Stock 소개",
  description: "아버지가 매일 쓰는 국내 주식 대시보드와 AI 에이전트 세 가지 — 설계와 실제 화면",
};

const GITHUB = "https://github.com/JiwooChoiBusiness/daddystock";

const DESIGN = [
  {
    t: "AI와 계산 분리",
    d: "“5일 새 20% 빠졌다가 오늘 오른 종목”을 물으면 AI는 도구 12개 중 필요한 것을 골라 조회 조건만 정하고, 종목 검색과 수익률 계산은 서버가 해요. 전략 실험실도 AI가 쓴 계산식을 직접 만든 해석기로 계산해, AI가 작성한 코드는 실행하지 않아요.",
  },
  {
    t: "종가 데이터 보정",
    d: "저녁에 받은 종가가 넥스트레이드·시간외 거래와 섞여 계속 바뀌는 문제를 찾았어요. 정규장 종가로 다시 저장하고, 다음 날 아침 KRX 공식 API 값으로 한 번 더 맞춰요.",
  },
  {
    t: "ML 예측 검증",
    d: "학습에 쓰지 않은 기간으로 일봉 ML 모델을 평가했을 때 5개 기준 중 확률 보정 하나를 통과하지 못했어요. 그래서 확률 대신 등급만 보여 주고, 실제 결과를 쌓아 확률 공개 여부를 다시 판단해요.",
  },
];

const FLOW = [
  { t: "데이터 수집", d: "KRX 공식 API(시세·지수)\n정보데이터시스템(투자자별 수급)" },
  { t: "예약 작업 7개", d: "저녁 수집·재시도·ML 계산\n점검(문제 있는 날만 관리자 알림)" },
  { t: "저장", d: "Upstash Redis\n260거래일 × 약 2,700종목" },
  { t: "화면 · AI", d: "Gemini 함수 호출 → 서버 계산\n대시보드 · 에이전트 3종" },
  { t: "알림", d: "카카오톡\n연속 등락 · 목표가 도달" },
];

interface Feature {
  img: string[];
  tag: string;
  t: string;
  d: string;
  points: string[];
}
const FEATURES: Feature[] = [
  {
    img: ["home"],
    tag: "대시보드",
    t: "마감 시황",
    d: "장이 끝나면 오늘 시장을 한 화면에 정리해요.",
    points: ["업종 지도와 돈이 몰린 곳·거래 쏠림", "직접 만든 리포트를 홈에 게시"],
  },
  {
    img: ["movers"],
    tag: "대시보드",
    t: "연속 등락 · 수급",
    d: "아버지가 매일 보시는 화면이에요.",
    points: ["정확히 N일 연속 오르거나 내린 종목", "외국인·기관 연속 순매수, 반등 패턴", "엑셀·PDF로 내보내기"],
  },
  {
    img: ["assistant"],
    tag: "AI 에이전트 ①",
    t: "데이터 비서",
    d: "“오늘 5% 넘게 오른 코스피 종목, 거래대금 큰 순으로”처럼 말로 물어요.",
    points: ["도구 12개 중 AI가 골라 조건만 정하고, 계산은 서버", "답 목록에 8일 미니 캔들", "고친 질문은 AI 평가 문항에 반영해 다시 확인"],
  },
  {
    img: ["report"],
    tag: "AI 에이전트 ②",
    t: "리포트 에이전트",
    d: "대화로 나만의 대시보드를 만들어요.",
    points: ["조회 → 화면 작성 → 숫자·안전 검사 → 한 번 고침", "버전 기록, 홈 게시, HTML·PDF 내보내기", "새로고침하면 AI 없이 같은 조회만 다시"],
  },
  {
    img: ["lab-chart", "lab-bulk"],
    tag: "AI 에이전트 ③",
    t: "전략 실험실",
    d: "“5일선이 20일선을 뚫으면 사고, 내려가면 팔아”라고 적으면 지난 데이터로 실험해요.",
    points: ["AI가 말을 계산식으로 바꾸고, 엔진이 식을 읽어 계산", "한 종목: 5년 차트에 산 날·판 날, 그냥 보유와 비교", "여러 종목: 수백 종목에 한꺼번에 → 통하는지 검증, 오늘 후보"],
  },
  {
    img: ["stock"],
    tag: "종목",
    t: "종목 화면",
    d: "차트와 신호, ML 등급을 함께 봐요.",
    points: ["이평선·RSI·MACD, 골든·데드크로스 표시", "ML 등급과 이유를 자연어로", "목표가·손절가 도달 시 카카오톡 알림"],
  },
];

const FIXES = [
  { q: "앞 질문의 숫자가 다음 답에 섞임", a: "답을 못 받은 질문은 대화 기록에서 빼고, 마지막 질문의 숫자만 쓰게 규칙 추가" },
  { q: "“5일 새 20% 빠졌다가 오늘 5% 오른 종목”을 못 찾음", a: "이평선 교차·연속 등락·봉 모양·순매수 합 등 지난 며칠의 조건을 검색에 연결" },
  { q: "“시가보다 5% 빠진 날” 같은 조건이 없음", a: "시가 대비 저가, 꼬리÷몸통 조건 추가, 종목 조회에 시가·고가·저가 포함" },
];

const NUMBERS = [
  ["151", "커밋"],
  ["179", "자동 시험"],
  ["59", "AI 평가 문항"],
  ["7", "예약 작업"],
];

function Shot({ name, alt }: { name: string; alt: string }) {
  return (
    <div className="overflow-hidden rounded-[22px] border border-subtle bg-base shadow-lg">
      <Image src={`/tour/${name}.png`} alt={alt} width={390} height={844} className="h-auto w-full" sizes="(max-width: 768px) 70vw, 300px" />
    </div>
  );
}

export default function TourPage() {
  return (
    <main className="mx-auto max-w-5xl px-5 pb-16 pt-10 sm:pt-14">
      {/* 머리 */}
      <section>
        <p className="text-[13px] font-semibold text-accent">개인 프로젝트 · 2026.10 ~ 운영 중</p>
        <h1 className="mt-2 text-[34px] font-extrabold leading-tight sm:text-[44px]">Daddy Stock</h1>
        <p className="mt-3 max-w-2xl text-[17px] leading-relaxed text-secondary sm:text-[19px]">
          아버지가 매일 쓰는 국내 주식 대시보드에 <b className="text-primary">AI 에이전트 세 가지</b>를 붙였어요. 기획부터 데이터 수집, AI 설계, 웹 화면, 운영까지 혼자 만들었어요.
        </p>
        <div className="mt-4 flex flex-wrap gap-1.5 text-[12.5px]">
          {["사용자 2명 (아버지·본인)", "Next.js · TypeScript", "Gemini 함수 호출", "Vercel · Upstash", "Python (ML 실험)", "카카오 API"].map((x) => (
            <span key={x} className="rounded-full bg-surface px-3 py-1.5 text-secondary">
              {x}
            </span>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          <a href={GITHUB} target="_blank" rel="noreferrer" className="flex h-11 items-center rounded-xl bg-accent px-5 text-[15px] font-semibold text-white">
            GitHub 소스 보기
          </a>
          <Link href="/login" className="flex h-11 items-center rounded-xl bg-surface px-5 text-[15px] font-semibold">
            로그인 (가족 전용)
          </Link>
        </div>
        <p className="mt-3 text-[12.5px] text-tertiary">실제 서비스는 가족 계정 전용이라, 이 페이지에서 실제 화면과 설계를 소개해요.</p>
      </section>

      {/* 설계 요약 */}
      <section className="mt-14">
        <h2 className="text-[22px] font-bold">설계 요약</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {DESIGN.map((x, i) => (
            <div key={x.t} className="rounded-2xl bg-surface p-5">
              <div className="text-[13px] font-bold text-accent">0{i + 1}</div>
              <div className="mt-1 text-[17px] font-bold">{x.t}</div>
              <p className="mt-2 text-[14px] leading-relaxed text-secondary">{x.d}</p>
            </div>
          ))}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-5">
          {FLOW.map((x, i) => (
            <div key={x.t} className="relative rounded-xl border border-subtle p-3.5">
              <div className="text-[12px] font-semibold text-tertiary">{i + 1}</div>
              <div className="text-[14.5px] font-bold">{x.t}</div>
              <p className="mt-1 whitespace-pre-line text-[12.5px] leading-snug text-secondary">{x.d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 기능 */}
      <section className="mt-14">
        <h2 className="text-[22px] font-bold">기능 요약</h2>
        <div className="mt-6 space-y-12">
          {FEATURES.map((f, i) => (
            <article key={f.t} className={`flex flex-col gap-6 sm:items-center ${i % 2 ? "sm:flex-row-reverse" : "sm:flex-row"}`}>
              <div className={`mx-auto grid w-full gap-3 sm:mx-0 ${f.img.length > 1 ? "max-w-[560px] grid-cols-2" : "max-w-[280px]"} sm:shrink-0`}>
                {f.img.map((n) => (
                  <Shot key={n} name={n} alt={`${f.t} 화면`} />
                ))}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-bold text-accent">{f.tag}</div>
                <h3 className="mt-1 text-[22px] font-bold">{f.t}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-secondary">{f.d}</p>
                <ul className="mt-3 space-y-1.5 text-[14px] leading-relaxed">
                  {f.points.map((p) => (
                    <li key={p} className="flex gap-2">
                      <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 실사용 개선 */}
      <section className="mt-16">
        <h2 className="text-[22px] font-bold">아버지의 질문 기록으로 고친 것</h2>
        <p className="mt-2 max-w-3xl text-[14.5px] leading-relaxed text-secondary">
          데이터 비서 질문을 90일 보관하고(아버지 동의), 하루치 기록을 읽어 문제를 찾았어요. 고친 질문은 AI 평가 문항에 반영해, 같은 문제가 다시 생기지 않는지 확인해요.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {FIXES.map((x) => (
            <div key={x.q} className="rounded-2xl bg-surface p-5">
              <div className="text-[12px] font-semibold text-down">문제</div>
              <div className="mt-0.5 text-[15px] font-bold leading-snug">{x.q}</div>
              <div className="mt-3 text-[12px] font-semibold text-accent">고친 것</div>
              <p className="mt-0.5 text-[14px] leading-relaxed text-secondary">{x.a}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 숫자 */}
      <section className="mt-14 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {NUMBERS.map(([n, l]) => (
          <div key={l} className="rounded-2xl bg-surface p-5 text-center">
            <div className="tabular text-[30px] font-extrabold text-accent">{n}</div>
            <div className="mt-1 text-[13px] text-secondary">{l}</div>
          </div>
        ))}
      </section>

      <footer className="mt-14 flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-6 text-[13px] text-tertiary">
        <span>Daddy Stock · 최지우 · 2026</span>
        <a href={GITHUB} target="_blank" rel="noreferrer" className="font-semibold text-secondary">
          GitHub
        </a>
      </footer>
    </main>
  );
}
