"use client";

import { useEffect, useRef } from "react";
import { useStorageValue } from "@/lib/hooks/useStorage";
import { EMPTY_WATCHLIST, WATCHLIST_KEY, type WatchlistItem } from "@/lib/storage/watchlist";
import { EMPTY_LEVELS, LEVELS_KEY, type LevelsMap } from "@/lib/storage/levels";
import {
  EMPTY_OVERRIDES,
  SIGNAL_OVERRIDES_KEY,
  type SignalOverrides,
} from "@/lib/storage/signalOverrides";
import { EMPTY_STORED_SETTINGS, SETTINGS_KEY, type DashSettings } from "@/lib/storage/settings";
import { EMPTY_PUSH, PUSH_KEY, syncPushRecord, type PushState } from "@/lib/push/client";

// 알림이 켜진 기기에서 관심종목/레벨/설정이 바뀌면 서버 스냅샷을 자동 갱신 (디바운스)
export default function PushSync() {
  const push = useStorageValue<PushState>(PUSH_KEY, EMPTY_PUSH);
  const watchlist = useStorageValue<WatchlistItem[]>(WATCHLIST_KEY, EMPTY_WATCHLIST);
  const levels = useStorageValue<LevelsMap>(LEVELS_KEY, EMPTY_LEVELS);
  const overrides = useStorageValue<SignalOverrides>(SIGNAL_OVERRIDES_KEY, EMPTY_OVERRIDES);
  const settings = useStorageValue<Partial<DashSettings>>(SETTINGS_KEY, EMPTY_STORED_SETTINGS);
  const firstRun = useRef(true);

  useEffect(() => {
    if (!push.enabled) return;
    // 첫 마운트는 페이지 로드일 뿐이므로 건너뜀 (변경 시에만 동기화)
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void syncPushRecord();
    }, 3000);
    return () => clearTimeout(timer);
  }, [push.enabled, watchlist, levels, overrides, settings]);

  return null;
}
