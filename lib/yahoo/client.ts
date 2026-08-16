// 야후 파이낸스 비공식 API를 아는 유일한 fetch 계층 (서버 전용).
// UA 헤더 없으면 403/429 빈발. query1 실패 시 query2 폴백 + 1회 백오프 재시도.

const HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export class YahooError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

export async function yahooFetch<T>(
  path: string,
  params: Record<string, string>,
  revalidateSeconds: number
): Promise<T> {
  const qs = new URLSearchParams(params).toString();
  let lastError: unknown = null;

  for (let attempt = 0; attempt < HOSTS.length; attempt++) {
    const url = `https://${HOSTS[attempt]}${path}?${qs}`;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(5000),
        next: { revalidate: revalidateSeconds },
      });
      if (res.status === 429 || res.status >= 500) {
        lastError = new YahooError(res.status, `upstream ${res.status}`);
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      // 404 등은 폴백해도 같은 결과 — 본문의 에러 구조를 호출자가 해석하도록 그대로 파싱
      return (await res.json()) as T;
    } catch (e) {
      lastError = e; // 타임아웃/네트워크 — 다음 호스트 시도
    }
  }
  if (lastError instanceof YahooError) throw lastError;
  throw new YahooError(502, lastError instanceof Error ? lastError.message : "yahoo fetch failed");
}
