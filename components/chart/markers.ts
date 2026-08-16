import type { SeriesMarker, UTCTimestamp } from "lightweight-charts";
import type { Signal } from "@/lib/types";

interface MarkerColors {
  up: string;
  down: string;
  muted: string; // pending 신호
}

/** Signal[] → lightweight-charts 마커. 같은 봉+방향 다중 신호는 "n건"으로 묶음 */
export function signalsToMarkers(
  signals: Signal[],
  gmtoffset: number,
  colors: MarkerColors
): SeriesMarker<UTCTimestamp>[] {
  const groups = new Map<string, Signal[]>();
  for (const s of signals) {
    const key = `${s.time}|${s.direction}`;
    const g = groups.get(key);
    if (g) g.push(s);
    else groups.set(key, [s]);
  }

  const markers: SeriesMarker<UTCTimestamp>[] = [];
  for (const group of groups.values()) {
    const s = group[0];
    const golden = s.direction === "golden";
    const tag = golden ? "골든" : "데드";
    const allPending = group.every((x) => x.pending);
    markers.push({
      time: (s.time + gmtoffset) as UTCTimestamp,
      position: golden ? "belowBar" : "aboveBar",
      shape: golden ? "arrowUp" : "arrowDown",
      color: allPending ? colors.muted : golden ? colors.up : colors.down,
      text:
        group.length > 1
          ? `${tag} ${group.length}건`
          : `${tag} ${s.pair.fastLabel}×${s.pair.slowLabel}`,
    });
  }
  markers.sort((a, b) => (a.time as number) - (b.time as number));
  return markers;
}
