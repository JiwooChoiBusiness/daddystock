import { describe, expect, it } from "vitest";
import { applyEdits, dataBrief, detect, numberHits, outline, parseOutput, safetyIssues, sanitize, titleOf, versionLabel, entry } from "./html";
import type { Source } from "./types";
import { sourceLabel } from "./data";

const src: Source = {
  id: "s1",
  label: "업종 등락",
  tool: "sector_summary",
  args: {},
  part: "top",
  columns: ["업종", "등락률", "거래대금억"],
  rows: [
    ["전기·전자", 4.83, 123456],
    ["증권", 5.21, 8812],
    ["화장품", -2.41, 1530],
  ],
  types: { 업종: "text", 등락률: "number", 거래대금억: "number" },
  fetchedAt: "2026-12-09T10:00:00.000Z",
  basDd: "20261209",
};

describe("모델 출력 해석", () => {
  it("문서 전체: summary·change 주석을 떼고, 코드 펜스와 앞뒤 설명을 걷어 냄", () => {
    const out = parseOutput("```html\n<!-- summary: 업종 등락을 보여 줘요 -->\n<!DOCTYPE html><html><head><title>업종 보기</title></head><body><h1>업종</h1></body></html>\n끝\n```");
    expect(out.kind).toBe("doc");
    if (out.kind !== "doc") return;
    expect(out.summary).toBe("업종 등락을 보여 줘요");
    expect(out.html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(out.html.endsWith("</html>")).toBe(true);
    expect(titleOf(out.html)).toBe("업종 보기");
  });
  it("SEARCH/REPLACE 블록 → edit, 적용은 그대로 찾고 없으면 공백 무시, 못 찾으면 실패 목록", () => {
    const out = parseOutput("<!-- change: 제목을 바꿨어요 -->\n<<<<<<< SEARCH\n<h1>업종</h1>\n=======\n<h1>업종 지도</h1>\n>>>>>>> REPLACE\n");
    expect(out.kind).toBe("edit");
    if (out.kind !== "edit") return;
    expect(out.change).toBe("제목을 바꿨어요");
    const [page, failed] = applyEdits("<body>\n  <h1>업종</h1>\n</body>", out.blocks);
    expect(page).toContain("<h1>업종 지도</h1>");
    expect(failed).toEqual([]);
    const [, f2] = applyEdits("<body><h2>다른</h2></body>", out.blocks);
    expect(f2.length).toBe(1);
    const [p3] = applyEdits("<div   class='a'>\n x </div>", [["<div class='a'> x </div>\n", "<div class='b'></div>\n"]]);
    expect(p3).toBe("<div class='b'></div>");
  });
  it("조각만 오면 문서로 감싸고, 아무것도 없으면 bad", () => {
    expect(parseOutput("<div>안녕</div>").kind).toBe("doc");
    expect(parseOutput("설명만 있어요").kind).toBe("bad");
    expect(detect("<<<<<<< SEARCH")).toBe("edit");
    expect(detect("<!DOCTYPE html>")).toBe("doc");
  });
});

describe("숫자 검사", () => {
  it("데이터 값·합계를 HTML 글이나 스크립트에 직접 쓰면 잡고, 연도·작은 수·계산 코드는 통과", () => {
    const page = `<html><body><h1>2026년 업종</h1><p>전기·전자 <b>4.83</b>% · 거래대금 123,456억</p>
      <div style="height:260px"></div><script>DS.render(function(){ var x = DS.sum(DS.rows('s1'),'거래대금억'); var y = 133798; });</script></body></html>`;
    const hits = numberHits(page, [src]);
    expect(hits.map((h) => h[0])).toEqual(["4.83", "123,456", "133798"]);
    expect(hits[2][1]).toBe("거래대금억 합계");
    const clean = `<html><body><h1>2026년</h1><b data-v="t"></b><div style="height:260px"></div></body></html>`;
    expect(numberHits(clean, [src])).toEqual([]);
  });
});

describe("안전 검사·정리", () => {
  it("이동·네트워크·저장소·외부 주소를 찾고, 지역 변수 location 은 통과", () => {
    const bad = `<script>fetch('/x'); window.location.href='/a'; localStorage.x=1;</script><img src="https://e.com/a.png"><link rel=stylesheet href="//cdn.x/a.css">`;
    const issues = safetyIssues(bad);
    expect(issues).toEqual(expect.arrayContaining(["네트워크 기능(fetch 등)", "페이지 이동(location)", "저장소(localStorage 등)"]));
    expect(issues.some((i) => i.includes("외부 주소"))).toBe(true);
    expect(safetyIssues(`<script>const location = row.지역; DS.render(function(){});</script>`)).toEqual([]);
    expect(safetyIssues(`<svg><script>alert(1)</script></svg>`)).toContain("svg · math 안의 스크립트");
  });
  it("정리: 밖을 부르는 태그·주소·CSS url 을 걷어 냄", () => {
    const out = sanitize(`<link href="https://x"><iframe src="//e"></iframe><img src="https://e.com/a.png"><a href="#top">위로</a><style>@import url(https://f);.a{background:url(https://g)}</style><svg><script>x()</script></svg>`);
    expect(out).not.toMatch(/<link|<iframe|@import|url\(https|<svg><script/);
    expect(out).toContain('data-blocked-src="https://e.com/a.png"');
    expect(out).toContain('href="#top"');
  });
});

describe("설명·버전 이름", () => {
  it("데이터 설명엔 컬럼 범위·종류와 예시 행, 화면 요약엔 제목·차트·표 수", () => {
    const brief = dataBrief([src], 1);
    expect(brief).toContain('s1 "업종 등락" · 행 3개 · 도구 sector_summary · 기준일 20261209');
    expect(brief).toContain("등락률(숫자 -2.41~5.21)");
    expect(brief).toContain("업종(글자 3종: 전기·전자, 증권, 화장품)");
    expect(outline(`<h1>업종</h1><h2>지도</h2><canvas></canvas><table></table>`)).toContain("제목: 업종 / 지도 · 차트 캔버스 1개 · 표 1개");
  });
  it("버전 이름: 성공한 바꾸는 도구만, 셋 이상이면 '외 N'", () => {
    expect(versionLabel([entry("query_data", true), entry("check_html", true), entry("write_html", true)])).toBe("데이터 조회 · HTML 작성");
    expect(versionLabel([entry("write_html", false)])).toBe("변경");
    expect(versionLabel([entry("query_data", true), entry("rename_report", true), entry("edit_html", true)])).toBe("데이터 조회 · 제목 변경 외 1");
  });
});

describe("데이터 이름 (대시보드에 보이는 출처)", () => {
  it("영어 도구·키 이름 대신 사람 말", () => {
    expect(sourceLabel("price_history", "history", "삼성전자", false)).toBe("삼성전자 추이");
    expect(sourceLabel("market_summary", "tradeValueTop5", undefined, true)).toBe("장 요약 · 거래대금 상위");
    expect(sourceLabel("market_summary", "gainersTop5_value10억이상", undefined, true)).toBe("장 요약 · 상승 상위");
    expect(sourceLabel("get_stock", "recentDays", "SK하이닉스", true)).toBe("SK하이닉스 · 최근 시세");
    expect(sourceLabel("screen_stocks", "top", undefined, true)).toBe("조건 검색 결과");
    expect(sourceLabel("find_investor_streaks", "top", undefined, false, { investor: "foreign" })).toBe("외국인 연속 수급 종목");
    expect(sourceLabel("index_history", "history", undefined, false)).toBe("코스피·코스닥 추이");
  });
});
