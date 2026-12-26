"use client";

import { useSessionState } from "@/lib/hooks/useSessionState";
import FlowsView from "./FlowsView";
import PatternView from "./PatternView";
import { ViewToggle, type MoversView } from "./MoversHeader";
import PriceView from "./PriceView";
import TurnView from "./TurnView";

// 연속 대시보드 — 카톡 [전체 보기]와 하단 "연속" 탭에서 열림.
// 가격(연속 상승·하락) / 수급(개인·외국인·기관 연속 순매수·순매도) / 반등 패턴(3봉) / 지표 전환(OBV·MACD) 전환. 각 화면은 자기 상태를 따로 가진다.

interface Props {
  basDd?: string;
  streakDays: number;
  markets: { KOSPI: boolean; KOSDAQ: boolean };
  view: MoversView;
}

export default function MoversClient({ basDd, streakDays, markets, view: initialView }: Props) {
  const [view, setView] = useSessionState<MoversView>("view", initialView); // 가격/수급/반등 패턴 탭도 기억
  const toggle = <ViewToggle view={view} onChange={setView} />;
  const body =
    view === "flow" ? (
      <FlowsView basDd={basDd} initialDays={streakDays} toggle={toggle} />
    ) : view === "pattern" ? (
      <PatternView basDd={basDd} toggle={toggle} />
    ) : view === "turn" ? (
      <TurnView basDd={basDd} toggle={toggle} />
    ) : (
      <PriceView basDd={basDd} streakDays={streakDays} markets={markets} toggle={toggle} />
    );
  return body;
}
