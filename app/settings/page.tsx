"use client";

import { useCallback, useState } from "react";
import KakaoSection from "@/components/settings/KakaoSection";
import { useStorageValue } from "@/lib/hooks/useStorage";
import {
  CHART_BARS_OPTIONS,
  EMPTY_STORED_SETTINGS,
  SETTINGS_KEY,
  mergeSettings,
  saveSettings,
  type DashSettings,
  type Theme,
} from "@/lib/storage/settings";
import { storageGet, storageSet } from "@/lib/storage/store";
import { EMPTY_RECENT, RECENT_KEY, type RecentData } from "@/lib/storage/recent";
import { EMPTY_WATCHLIST, MAX_WATCHLIST, WATCHLIST_KEY, type WatchlistItem } from "@/lib/storage/watchlist";
import { EMPTY_LEVELS, LEVELS_KEY, type LevelsMap, type StockLevels } from "@/lib/storage/levels";
import {
  EMPTY_OVERRIDES,
  SIGNAL_OVERRIDES_KEY,
  type SignalOverrides,
} from "@/lib/storage/signalOverrides";
import { MAX_MA_LINES } from "@/lib/presets";
import type { MaConfig } from "@/lib/types";
import {
  EMPTY_PUSH,
  PUSH_KEY,
  disablePush,
  enablePush,
  pushSupported,
  sendTestPush,
  type PushState,
} from "@/lib/push/client";

// 가져오기 페이로드 정화: 잘못된 JSON이 localStorage에 영속돼 앱 전역이 깨지는 것을 방지
function sanitizeLevels(raw: unknown): LevelsMap | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: LevelsMap = {};
  const num = (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
  for (const [symbol, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    const levels: StockLevels = {
      entry: num(v.entry),
      qty: num(v.qty),
      target: num(v.target),
      stop: num(v.stop),
      memo: typeof v.memo === "string" ? v.memo.slice(0, 80) : undefined,
      updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : Date.now(),
    };
    if (levels.entry != null || levels.qty != null || levels.target != null || levels.stop != null || levels.memo) {
      out[symbol] = levels;
    }
  }
  return out;
}

function sanitizeSignalOverrides(raw: unknown): SignalOverrides | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: SignalOverrides = {};
  for (const [symbol, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const gap = (value as Record<string, unknown>).minGapPct;
    if (typeof gap === "number" && Number.isFinite(gap) && gap >= 0 && gap <= 5) {
      out[symbol] = { minGapPct: gap };
    }
  }
  return out;
}

function sanitizeImport(payload: unknown): {
  settings?: Partial<DashSettings>;
  watchlist?: WatchlistItem[];
  recent?: RecentData;
  levels?: LevelsMap;
  signalOverrides?: SignalOverrides;
} | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  if (p.version !== 1) return null;

  const out: {
    settings?: Partial<DashSettings>;
    watchlist?: WatchlistItem[];
    recent?: RecentData;
    levels?: LevelsMap;
    signalOverrides?: SignalOverrides;
  } = {};

  const levels = sanitizeLevels(p.levels);
  if (levels) out.levels = levels;
  const signalOverrides = sanitizeSignalOverrides(p.signalOverrides);
  if (signalOverrides) out.signalOverrides = signalOverrides;

  if (p.settings && typeof p.settings === "object") {
    const s = p.settings as Record<string, unknown>;
    const st: Partial<DashSettings> = {};
    if (Array.isArray(s.maLines)) {
      const lines: MaConfig[] = s.maLines
        .filter(
          (l): l is Record<string, unknown> =>
            !!l &&
            typeof l === "object" &&
            typeof (l as Record<string, unknown>).id === "string" &&
            typeof (l as Record<string, unknown>).period === "number" &&
            ((l as Record<string, unknown>).type === "SMA" || (l as Record<string, unknown>).type === "EMA") &&
            typeof (l as Record<string, unknown>).color === "string"
        )
        .map((l) => ({
          id: l.id as string,
          period: Math.max(1, Math.min(300, Math.round(l.period as number))),
          type: l.type as MaConfig["type"],
          color: l.color as string,
          visible: l.visible !== false,
        }))
        .slice(0, MAX_MA_LINES);
      if (lines.length > 0) st.maLines = lines;
    }
    if (s.indicators && typeof s.indicators === "object") {
      const i = s.indicators as Record<string, unknown>;
      st.indicators = { rsi: !!i.rsi, macd: !!i.macd, disparity: !!i.disparity };
    }
    if (typeof s.disparityBase === "number") {
      st.disparityBase = Math.max(5, Math.min(120, Math.round(s.disparityBase)));
    }
    if (s.signal && typeof s.signal === "object") {
      const g = s.signal as Record<string, unknown>;
      if (typeof g.confirmBars === "number" && typeof g.minGapPct === "number") {
        st.signal = {
          confirmBars: Math.max(0, Math.min(5, Math.round(g.confirmBars))),
          minGapPct: Math.max(0, Math.min(5, g.minGapPct)),
        };
      }
    }
    if (s.theme === "dark" || s.theme === "light") st.theme = s.theme;
    if (typeof s.chartBars === "number" && (CHART_BARS_OPTIONS as readonly number[]).includes(s.chartBars)) {
      st.chartBars = s.chartBars;
    }
    out.settings = st;
  }

  if (Array.isArray(p.watchlist)) {
    out.watchlist = p.watchlist
      .filter(
        (w): w is Record<string, unknown> =>
          !!w &&
          typeof w === "object" &&
          typeof (w as Record<string, unknown>).symbol === "string" &&
          typeof (w as Record<string, unknown>).name === "string"
      )
      .map((w) => ({
        symbol: w.symbol as string,
        name: w.name as string,
        addedAt: typeof w.addedAt === "number" ? w.addedAt : Date.now(),
      }))
      .slice(0, MAX_WATCHLIST);
  }

  if (p.recent && typeof p.recent === "object") {
    const r = p.recent as Record<string, unknown>;
    out.recent = {
      searches: Array.isArray(r.searches)
        ? r.searches.filter((x): x is string => typeof x === "string").slice(0, 10)
        : [],
      symbols: Array.isArray(r.symbols)
        ? r.symbols
            .filter(
              (x): x is Record<string, unknown> =>
                !!x &&
                typeof x === "object" &&
                typeof (x as Record<string, unknown>).symbol === "string" &&
                typeof (x as Record<string, unknown>).name === "string"
            )
            .map((x) => ({
              symbol: x.symbol as string,
              name: x.name as string,
              viewedAt: typeof x.viewedAt === "number" ? x.viewedAt : Date.now(),
            }))
            .slice(0, 10)
        : [],
    };
  }

  return out;
}

const CONFIRM_OPTIONS = [
  { value: 0, label: "즉시", desc: "교차 즉시 신호" },
  { value: 1, label: "1봉 유지", desc: "다음 봉까지 유지 시 확정 (기본)" },
  { value: 2, label: "2봉 유지", desc: "보수적 — 속임수 신호 최소화" },
];

const GAP_MIN = 0;
const GAP_MAX = 0.8;
const GAP_STEP = 0.05;

export default function SettingsPage() {
  const stored = useStorageValue<Partial<DashSettings>>(SETTINGS_KEY, EMPTY_STORED_SETTINGS);
  const settings = mergeSettings(stored);
  const [toast, setToast] = useState<string | null>(null);
  const push = useStorageValue<PushState>(PUSH_KEY, EMPTY_PUSH);
  const [pushBusy, setPushBusy] = useState(false);

  async function onTogglePush() {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      if (push.enabled) {
        await disablePush();
        showToast("알림을 껐어요");
      } else {
        const result = await enablePush();
        showToast(result.ok ? "알림을 켰어요" : result.reason);
      }
    } finally {
      setPushBusy(false);
    }
  }

  async function onTestPush() {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      const ok = await sendTestPush();
      showToast(ok ? "테스트 알림을 보냈어요 — 잠시 후 도착해요" : "발송에 실패했어요");
    } finally {
      setPushBusy(false);
    }
  }

  function update(patch: Partial<DashSettings>) {
    saveSettings({ ...settings, ...patch });
  }

  // 안정된 참조 (KakaoSection의 effect 의존성)
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  }, []);

  async function exportSettings() {
    const payload = {
      version: 1,
      settings: storageGet<Partial<DashSettings>>(SETTINGS_KEY, EMPTY_STORED_SETTINGS),
      watchlist: storageGet<WatchlistItem[]>(WATCHLIST_KEY, EMPTY_WATCHLIST),
      recent: storageGet<RecentData>(RECENT_KEY, EMPTY_RECENT),
      levels: storageGet<LevelsMap>(LEVELS_KEY, EMPTY_LEVELS),
      signalOverrides: storageGet<SignalOverrides>(SIGNAL_OVERRIDES_KEY, EMPTY_OVERRIDES),
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload));
      showToast("설정을 클립보드에 복사했어요");
    } catch {
      showToast("클립보드 복사에 실패했어요");
    }
  }

  async function importSettings() {
    try {
      const text = window.prompt("내보내기로 복사한 설정 JSON을 붙여넣어 주세요");
      if (!text) return;
      const sanitized = sanitizeImport(JSON.parse(text));
      if (!sanitized) {
        showToast("형식이 올바르지 않아요");
        return;
      }
      // 파괴적 교체 — 범위를 알려주고 확인 받기
      const ok = window.confirm(
        `관심종목 ${sanitized.watchlist?.length ?? 0}개, 포지션 ${
          Object.keys(sanitized.levels ?? {}).length
        }개로 지금 데이터를 교체해요. 계속할까요?`
      );
      if (!ok) return;
      if (sanitized.settings) storageSet(SETTINGS_KEY, sanitized.settings);
      if (sanitized.watchlist) storageSet(WATCHLIST_KEY, sanitized.watchlist);
      if (sanitized.recent) storageSet(RECENT_KEY, sanitized.recent);
      if (sanitized.levels) storageSet(LEVELS_KEY, sanitized.levels);
      if (sanitized.signalOverrides) storageSet(SIGNAL_OVERRIDES_KEY, sanitized.signalOverrides);
      showToast("설정을 불러왔어요");
    } catch {
      showToast("형식이 올바르지 않아요");
    }
  }

  return (
    <main className="px-5 pt-6">
      <h1 className="text-2xl font-bold">설정</h1>

      {/* 테마 */}
      <section className="mt-6">
        <h2 className="text-[13px] font-medium text-secondary">화면</h2>
        <div className="mt-2 flex items-center justify-between rounded-2xl bg-surface p-4">
          <span className="text-[15px]">테마</span>
          <div className="flex gap-1 rounded-xl bg-base p-1">
            {(
              [
                ["dark", "다크"],
                ["light", "라이트"],
              ] as [Theme, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                onClick={() => update({ theme: value })}
                className={`h-8 rounded-lg px-4 text-[13px] font-semibold ${
                  settings.theme === value ? "bg-fill text-primary" : "text-tertiary"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 차트 */}
      <section className="mt-6">
        <h2 className="text-[13px] font-medium text-secondary">차트</h2>
        <div className="mt-2 rounded-2xl bg-surface p-4">
          <div className="text-[15px]">처음 보이는 봉 개수</div>
          <p className="mt-0.5 text-[12px] text-tertiary">종목 차트를 열면 최근 봉이 이만큼 확대돼 보여요 · 손가락으로 밀거나 오므려 더 볼 수 있어요</p>
          <div className="mt-3 flex gap-1 rounded-xl bg-base p-1">
            {CHART_BARS_OPTIONS.map((n) => (
              <button
                key={n}
                onClick={() => update({ chartBars: n })}
                className={`h-9 flex-1 rounded-lg text-[14px] font-semibold ${
                  settings.chartBars === n ? "bg-fill text-primary" : "text-tertiary"
                }`}
              >
                {n}개
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 푸시 알림 */}
      <section className="mt-6">
        <h2 className="text-[13px] font-medium text-secondary">알림</h2>
        <KakaoSection onToast={showToast} />
        <div className="mt-2 rounded-2xl bg-surface p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[15px]">푸시 알림</div>
              <p className="mt-0.5 text-[12px] text-tertiary">
                목표가·손절가 도달과 골든/데드크로스 확정을 알려드려요
              </p>
            </div>
            <button
              onClick={onTogglePush}
              disabled={pushBusy}
              className={`h-9 shrink-0 rounded-full px-4 text-[13px] font-semibold disabled:opacity-50 ${
                push.enabled ? "bg-accent text-white" : "bg-fill text-primary"
              }`}
            >
              {push.enabled ? "켜짐" : "켜기"}
            </button>
          </div>
          {push.enabled && (
            <button
              onClick={onTestPush}
              disabled={pushBusy}
              className="mt-3 h-10 w-full rounded-xl bg-base text-[13px] font-semibold text-secondary disabled:opacity-50"
            >
              테스트 알림 보내기
            </button>
          )}
          {!pushSupported() && (
            <p className="mt-3 border-t border-subtle pt-3 text-[12px] text-tertiary">
              아이폰은 사파리에서 <b>공유 → 홈 화면에 추가</b> 후, 홈 화면 아이콘으로 열어야 알림을
              켤 수 있어요
            </p>
          )}
        </div>
      </section>

      {/* 신호 감지 */}
      <section className="mt-6">
        <h2 className="text-[13px] font-medium text-secondary">크로스 신호 감지</h2>
        <div className="mt-2 rounded-2xl bg-surface p-4">
          <div className="text-[15px]">확정 기준</div>
          <p className="mt-0.5 text-[12px] text-tertiary">
            교차 후 부호가 유지돼야 신호로 확정해요. 분봉에서는 1봉 더 엄격해요.
          </p>
          <div className="mt-3 flex gap-1.5">
            {CONFIRM_OPTIONS.map((o) => (
              <button
                key={o.value}
                onClick={() => update({ signal: { ...settings.signal, confirmBars: o.value } })}
                className={`h-9 flex-1 rounded-xl text-[13px] font-semibold ${
                  settings.signal.confirmBars === o.value ? "bg-fill text-primary" : "bg-base text-tertiary"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[12px] text-secondary">
            {CONFIRM_OPTIONS.find((o) => o.value === settings.signal.confirmBars)?.desc}
          </p>

          <div className="mt-4 flex items-baseline justify-between border-t border-subtle pt-4">
            <span className="text-[15px]">최소 이격 필터</span>
            <span className="tabular text-[16px] font-bold text-accent">
              {settings.signal.minGapPct.toFixed(2)}%
            </span>
          </div>
          <p className="mt-0.5 text-[12px] text-tertiary">
            교차 시점의 두 이평선 간격이 이보다 작으면 노이즈로 보고 무시해요. 높일수록 신호는
            줄고 신뢰도는 올라가요. 종목 화면에서 &ldquo;맞춤 필터&rdquo;를 적용한 종목은 그
            값이 우선해요.
          </p>
          <input
            type="range"
            min={GAP_MIN}
            max={GAP_MAX}
            step={GAP_STEP}
            value={settings.signal.minGapPct}
            onChange={(e) =>
              update({ signal: { ...settings.signal, minGapPct: Number(e.target.value) } })
            }
            aria-label="최소 이격 필터"
            className="mt-3 h-8 w-full"
            style={{ accentColor: "var(--accent)" }}
          />
          <div className="flex justify-between text-[11px] text-tertiary">
            <span>0% (끔)</span>
            <span>0.40%</span>
            <span>0.80%</span>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-subtle pt-4">
            <div>
              <div className="text-[15px]">이격도 기준선</div>
              <p className="mt-0.5 text-[12px] text-tertiary">이격도 지표가 비교할 이동평균 기간</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => update({ disparityBase: Math.max(5, settings.disparityBase - 5) })}
                className="h-9 w-9 rounded-xl bg-base text-[16px]"
              >
                −
              </button>
              <span className="tabular w-8 text-center text-[15px] font-semibold">{settings.disparityBase}</span>
              <button
                onClick={() => update({ disparityBase: Math.min(120, settings.disparityBase + 5) })}
                className="h-9 w-9 rounded-xl bg-base text-[16px]"
              >
                +
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 백업 */}
      <section className="mt-6">
        <h2 className="text-[13px] font-medium text-secondary">백업</h2>
        <p className="mt-1 text-[12px] text-tertiary">
          관심종목과 설정은 이 기기 브라우저에만 저장돼요. 기기를 옮길 땐 내보내기/가져오기를 사용하세요.
        </p>
        <div className="mt-2 flex gap-2">
          <button onClick={exportSettings} className="h-11 flex-1 rounded-xl bg-surface text-[14px] font-semibold">
            내보내기 (복사)
          </button>
          <button onClick={importSettings} className="h-11 flex-1 rounded-xl bg-surface text-[14px] font-semibold">
            가져오기 (붙여넣기)
          </button>
        </div>
      </section>

      <p className="mt-8 pb-4 text-[11px] leading-relaxed text-tertiary">
        시세는 야후 파이낸스 비공식 데이터로 지연·오류가 있을 수 있어요. 이 앱의 신호는 투자 조언이
        아니며, 투자 판단의 책임은 본인에게 있어요.
      </p>

      {toast && (
        <div className="fixed inset-x-0 bottom-20 z-50 flex justify-center px-5">
          <div className="rounded-xl bg-elevated px-4 py-3 text-[13px] shadow-lg">{toast}</div>
        </div>
      )}
    </main>
  );
}
