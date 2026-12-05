# 추세 대시보드 (daddystock)

이동평균 크로스오버로 추세 전환을 감지하는 개인용 주식 대시보드.
한국(코스피/코스닥) + 해외 주식 지원, 토스증권 스타일 모바일 웹.

## 기능

- 티커 검색: 한글 종목명(삼성전자) → 로컬 KRX 인덱스, 영문/심볼(AAPL) → 야후 검색
- 차트: 캔들 + 거래량, 일/주/월/5분/15분/60분봉 (lightweight-charts v5)
- 이동평균: 최대 6개 동시 표시, SMA/EMA·기간·색상 설정, 고정 프리셋 4종
- 보조지표: RSI(14) / MACD(12,26,9) / 이격도 — 토글식 pane
- 크로스 신호: 인접 MA쌍 골든/데드크로스 자동 감지 → 차트 마커 + 신호 기록 + 추세 요약
  - 노이즈 필터: 확정 봉 수(confirmBars), 최소 이격(minGapPct) — 설정에서 조정
- 관심종목: 최대 20개, 홈에서 현재가/등락률 + 최근 3일 내 신호 배지
- 설정 백업: JSON 내보내기/가져오기 (localStorage 기반, 기기 간 이동용)

## 실행

```bash
npm install
npm run dev     # http://localhost:3000
npm test        # 지표/신호 엔진 단위 테스트 (Vitest)
```

## 배포 (GitHub + Vercel)

1. 이 저장소를 GitHub에 push
2. [vercel.com](https://vercel.com) → Add New Project → GitHub 저장소 `daddystock` import → Deploy
3. 이후 `git push`만 하면 자동 재배포. 휴대폰에서 배포 URL 접속 → 공유 → "홈 화면에 추가" 하면 앱처럼 사용 가능

## 데이터 소스

- 시세: 야후 파이낸스 비공식 API (`/api/chart`, `/api/search`가 서버에서 프록시)
  - 비공식 API라 예고 없이 변경될 수 있음. 야후 의존 코드는 `lib/yahoo/`에 격리되어 있어 소스 교체 시 이 폴더만 수정
  - 분봉 한도: 5분/15분 ≈ 최근 60일, 60분 ≈ 최근 2년 (`lib/yahoo/limits.ts`)
- 한글 종목명 인덱스: `data/krx.json` (KRX 상장법인목록, 2,632종목)
  - **갱신 방법**: `node scripts/build-krx-index.mjs` 실행 후 커밋 (신규 상장/폐지 반영, 분기 1회 정도 권장)
  - 미등재 신규 종목은 야후 심볼 직접 입력으로 조회 가능 (예: `123456.KQ`)
  - 한글 검색은 상장법인 대상 — 국내 ETF는 영문/심볼 검색 사용

## 구조

```
app/api/          야후 프록시 (chart, search) — 캐시 헤더로 Vercel 엣지 캐시 활용
lib/yahoo/        야후 API 어댑터 (서버 전용, 유일하게 야후를 아는 곳)
lib/indicators/   SMA·EMA·RSI·MACD·이격도 — 순수 함수 + 테스트
lib/signals/      크로스 감지·추세 요약 — 순수 함수 + 테스트 (푸시 알림 확장 시 재사용)
lib/storage/      localStorage 계층 (td.v1.* 네임스페이스, 구독형 스토어)
components/       차트·검색·관심종목·설정 UI
data/krx.json     KRX 전 종목 한글 인덱스 (생성 파일)
```

## 알림·예약 작업

- 알림은 **카카오톡 저녁 알림** 하나 (웹 푸시는 2026-12에 없앰 — `public/sw.js`는 예전 기기의 서비스 워커를 스스로 해제하는 용도로만 남김)
- 예약 실행은 모두 **Vercel Cron** (`vercel.json`) — GitHub Actions 워크플로는 수동 실행 전용
- 서버 저장소: Upstash Redis (`lib/server/objectStore.ts`, 환경변수 `KV_REST_API_URL`/`KV_REST_API_TOKEN`)

## 로드맵

- MACD 크로스 신호, 사용자 정의 프리셋, 종목별 MA 설정, 접근 암호

## 주의

시세는 지연·오류가 있을 수 있으며, 이 앱의 신호는 투자 조언이 아닙니다.
