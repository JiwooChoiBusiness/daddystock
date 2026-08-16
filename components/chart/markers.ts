import type { SeriesMarker, UTCTimestamp } from "lightweight-charts";
import type { Signal } from "@/lib/types";

interface MarkerColors {
  gc: string; // 골든크로스 (캔들 색과 구분되는 전용 색)
  dc: string; // 데드크로스
  muted: string; // pending 신호 / 선택 모드에서 비선택 신호
}

/** 신호 식별 키 (선택 상태 매칭용) */
export function signalKey(s: Pick<Signal, "time" | "direction" | "pair">): string {
  return `${s.time}|${s.direction}|${s.pair.fastLabel}x${s.pair.slowLabel}`;
}

/**
 * Signal[] → lightweight-charts 마커. 같은 봉+방향 다중 신호는 "n건"으로 묶음.
 * selectedKey가 있으면 해당 신호만 크게 강조하고 나머지는 흐리게 (신호 카드 탭 → 차트 연결).
 */
export function signalsToMarkers(
  signals: Signal[],
  gmtoffset: number,
  colors: MarkerColors,
  selectedKey?: string | null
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
    const isSelected = selectedKey != null && group.some((x) => signalKey(x) === selectedKey);
    const baseColor = allPending ? colors.muted : golden ? colors.gc : colors.dc;
    markers.push({
      time: (s.time + gmtoffset) as UTCTimestamp,
      position: golden ? "belowBar" : "aboveBar",
      shape: golden ? "arrowUp" : "arrowDown",
      // 선택 모드: 선택된 신호만 원래 색 + 크게, 나머지는 흐리게·텍스트 없이
      color: selectedKey != null && !isSelected ? colors.muted : baseColor,
      size: isSelected ? 2 : 1,
      // 상세(어느 선 교차인지)는 카드·배너가 설명 — 차트는 짧게
      text:
        selectedKey != null && !isSelected
          ? undefined
          : group.length > 1
            ? `${tag} ${group.length}건`
            : tag,
    });
  }
  markers.sort((a, b) => (a.time as number) - (b.time as number));
  return markers;
}
