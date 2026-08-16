// KRX 상장법인 목록 → data/krx.json 인덱스 생성
// 실행: node scripts/build-krx-index.mjs
// 신규 상장/상장폐지 반영이 필요할 때 재실행 후 커밋한다.
//
// 응답 형식 (2026-08 확인): EUC-KR HTML 테이블, 컬럼 순서
//   회사명 | 시장구분(유가/코스닥/코넥스) | 종목코드 | 업종 | ...
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const MARKET_MAP = {
  유가: { market: "KOSPI", suffix: ".KS" },
  코스닥: { market: "KOSDAQ", suffix: ".KQ" },
  // 코넥스는 야후에 없으므로 제외
};

const url = "https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13";
const res = await fetch(url, {
  headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
});
if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
const html = new TextDecoder("euc-kr").decode(await res.arrayBuffer());

const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)];
const all = [];
for (const [, row] of rows) {
  const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, c]) =>
    c.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
  );
  if (cells.length < 3) continue; // 헤더(th) 행 등
  const [name, marketRaw, code] = cells;
  const m = MARKET_MAP[marketRaw];
  if (!m || !/^\d{6}$/.test(code)) continue;
  all.push({ name, symbol: code + m.suffix, market: m.market });
}
if (all.length < 1000) throw new Error(`only ${all.length} rows parsed — page format may have changed`);

all.sort((a, b) => a.name.localeCompare(b.name, "ko"));

const outDir = path.join(import.meta.dirname, "..", "data");
await mkdir(outDir, { recursive: true });
const outPath = path.join(outDir, "krx.json");
await writeFile(outPath, JSON.stringify(all), "utf8");

const counts = all.reduce((m, x) => ((m[x.market] = (m[x.market] ?? 0) + 1), m), {});
console.log(`wrote ${outPath}: ${all.length} symbols`, counts);
