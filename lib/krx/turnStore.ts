import { computeTurns, type TurnSnapshot } from "./turns";
import { loadRecentSnapshots, loadTurns, priceDates, saveTurns } from "./snapshot";

/** dd(포함) 이하의 가장 최근 시세 날짜 */
export async function turnDate(dd?: string): Promise<string | null> {
  return (await priceDates()).filter((d) => !dd || d <= dd).at(-1) ?? null;
}

/**
 * 그날의 지표 전환. 저녁 ML 크론(20시대)이 미리 저장하고, 그 전이면(18~20시, 처음 배포한 날) 여기서 한 번 계산해 저장.
 * 크론이 나중에 다시 저장하므로 저녁에 시세가 고쳐져도 맞춰진다
 */
export async function turnsFor(dd: string): Promise<TurnSnapshot | null> {
  const saved = await loadTurns(dd);
  if (saved) return saved;
  const days = await loadRecentSnapshots(260, dd);
  if (days.at(-1)?.basDd !== dd) return null;
  const made = computeTurns(days);
  if (made) await saveTurns(made).catch((e) => console.error("[turns] save", e));
  return made;
}
