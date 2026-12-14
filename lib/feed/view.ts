// 인플루언서·소식 화면용 순수 함수 — 숫자·시간 표시, 그 말이 맞았는지, 홈 '최근 언급' 줄 고르기
import type { FeedItem, Mention } from "./types";

export const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 10) / 10)}%`;
export const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary");
export function ago(t: number, now: number) {
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 60) return `${m}분 전`;
  if (m < 24 * 60) return `${Math.round(m / 60)}시간 전`;
  const d = new Date(t + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}
export const symbolOf = (m: Pick<Mention, "code" | "market">) => `${m.code}.${m.market === "KOSDAQ" ? "KQ" : "KS"}`;
export const STANCE = { pos: "좋게 봤어요", neg: "안 좋게 봤어요", neu: "언급만" } as const;

/** 그 말이 맞았는지: 5거래일 뒤 방향이 말한 쪽과 같으면 맞음. 5일이 안 지났으면 '아직' */
export function verdict(m: Mention): { text: string; ok: boolean | null } | null {
  const p = m.perf;
  if (!p) return null;
  if (p.r5 != null && m.stance !== "neu") {
    const ok = m.stance === "pos" ? p.r5 > 0 : p.r5 < 0;
    return { text: ok ? "맞았어요" : "빗나갔어요", ok };
  }
  if (p.r5 == null && p.rNow != null) return { text: "아직 5일 안 됨", ok: null };
  return null;
}

export type FeedItemView = Pick<FeedItem, "id" | "sourceId" | "url" | "title" | "publishedAt" | "status" | "summary" | "mentions">;
export type HomeRow =
  | { key: string; person: string; at: number; kind: "mention"; mention: Mention }
  | { key: string; person: string; at: number; kind: "video"; title: string; url: string };

/** 홈 '최근 언급' 줄: 최근 영상의 종목 언급(같은 종목은 한 번) — 좋게·안 좋게 본 것 먼저(처음엔 사람마다 하나씩), 모자라면 '언급만', 그래도 모자라면 최근 영상 제목 */
export function homeRows(people: { name: string; items: FeedItemView[] }[], limit = 3): HomeRow[] {
  const all = people.flatMap((p) => p.items.filter((i) => i.status === "done").map((i) => ({ p: p.name, i }))).sort((a, b) => b.i.publishedAt - a.i.publishedAt);
  const rows: HomeRow[] = [];
  const codes = new Set<string>();
  const usedPerson = new Set<string>();
  const usedItem = new Set<string>();
  // 1) 좋게·안 좋게 본 종목, 사람마다 하나씩 2) 같은 사람 더 3) 그래도 모자라면 '언급만' 종목 (영상 제목보다 종목 이야기가 나아서 — 2026-12-14 첫 수집에서 부동산 영상이 홈에 뜸)
  for (const [onePerPerson, neutral] of [[true, false], [false, false], [false, true]] as const) {
    for (const { p, i } of all) {
      if (rows.length >= limit) break;
      if (onePerPerson && usedPerson.has(p)) continue;
      const m = (i.mentions ?? []).find((x) => x.code && (neutral ? x.stance === "neu" : x.stance !== "neu") && !codes.has(x.code));
      if (!m) continue;
      codes.add(m.code!);
      usedPerson.add(p);
      usedItem.add(i.id);
      rows.push({ key: `${i.id}:${m.code}`, person: p, at: i.publishedAt, kind: "mention", mention: m });
    }
  }
  for (const { p, i } of all) {
    if (rows.length >= limit) break;
    if (usedItem.has(i.id)) continue;
    usedItem.add(i.id);
    rows.push({ key: i.id, person: p, at: i.publishedAt, kind: "video", title: i.title, url: i.url });
  }
  return rows.sort((a, b) => b.at - a.at);
}
