"use client";

import { useEffect } from "react";
import { useStorageValue } from "@/lib/hooks/useStorage";
import {
  EMPTY_STORED_SETTINGS,
  SETTINGS_KEY,
  mergeSettings,
  type DashSettings,
} from "@/lib/storage/settings";

/** 설정의 테마를 <html data-theme>에 반영 (초기 FOUC 방지는 layout의 인라인 스크립트가 담당) */
export default function ThemeApplier() {
  const stored = useStorageValue<Partial<DashSettings>>(SETTINGS_KEY, EMPTY_STORED_SETTINGS);
  const theme = mergeSettings(stored).theme;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return null;
}
