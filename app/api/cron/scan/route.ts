import { NextRequest, NextResponse } from "next/server";
import { fetchChart } from "@/lib/yahoo/chart";
import { computeMaCrossSignals, detectOptionsFrom } from "@/lib/signals";
import type { ChartResponse } from "@/lib/types";
import type { PushPayload } from "@/lib/push/types";
import { getAllDevices, saveDevice } from "@/lib/push/store";
import { pushConfigured, sendPush } from "@/lib/push/send";
import { formatPrice } from "@/lib/format";

// 외부 스케줄러(GitHub Actions)가 호출하는 알림 스캔.
// mode=levels: 목표가/손절가 도달 (장중 10분 간격)
// mode=cross:  일봉 골든/데드크로스 확정 (장 마감 후)
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  if (!pushConfigured()) {
    return NextResponse.json({ error: { code: "PUSH_NOT_CONFIGURED" } }, { status: 503 });
  }
  const mode = req.nextUrl.searchParams.get("mode") === "cross" ? "cross" : "levels";

  const devices = await getAllDevices();
  if (devices.length === 0) return NextResponse.json({ ok: true, devices: 0, sent: 0 });

  // 기기 간 중복 종목은 한 번만 조회
  const symbols = new Set<string>();
  for (const d of devices) {
    for (const w of d.watchlist) symbols.add(w.symbol);
    if (mode === "levels") for (const s of Object.keys(d.levels)) symbols.add(s);
  }
  const charts = new Map<string, ChartResponse>();
  await Promise.all(
    [...symbols].map(async (s) => {
      try {
        charts.set(s, await fetchChart(s, "1d"));
      } catch {
        // 조회 실패 종목은 이번 스캔에서 건너뜀
      }
    })
  );

  let sent = 0;
  let generated = 0; // 조건 충족으로 만들어진 알림 수 (발송 성공 여부와 무관 — 운영 진단용)
  for (const device of devices) {
    const alerts = device.alerts ?? { sent: {}, lastCrossTime: {} };
    const nameOf = (symbol: string) =>
      device.watchlist.find((w) => w.symbol === symbol)?.name ?? symbol;
    const notifications: PushPayload[] = [];

    if (mode === "levels") {
      for (const [symbol, lv] of Object.entries(device.levels)) {
        const chart = charts.get(symbol);
        if (!chart) continue;
        const price = chart.meta.regularMarketPrice;
        const currency = chart.meta.currency;
        const url = `/stock/${encodeURIComponent(symbol)}`;
        if (lv.target != null && price >= lv.target) {
          const key = `${symbol}|target|${lv.target}`;
          if (!alerts.sent[key]) {
            alerts.sent[key] = Date.now();
            notifications.push({
              title: `🎯 ${nameOf(symbol)} 목표가 도달`,
              body: `현재 ${formatPrice(price, currency)} · 목표 ${formatPrice(lv.target, currency)}`,
              url,
            });
          }
        }
        if (lv.stop != null && price <= lv.stop) {
          const key = `${symbol}|stop|${lv.stop}`;
          if (!alerts.sent[key]) {
            alerts.sent[key] = Date.now();
            notifications.push({
              title: `⚠️ ${nameOf(symbol)} 손절가 이탈`,
              body: `현재 ${formatPrice(price, currency)} · 손절선 ${formatPrice(lv.stop, currency)}`,
              url,
            });
          }
        }
      }
    } else {
      for (const w of device.watchlist) {
        const chart = charts.get(w.symbol);
        if (!chart || chart.candles.length === 0) continue;
        const overrideGap = device.signalOverrides?.[w.symbol]?.minGapPct;
        const signals = computeMaCrossSignals(
          w.symbol,
          chart.candles,
          device.maLines,
          detectOptionsFrom(
            { ...device.signal, minGapPct: overrideGap ?? device.signal.minGapPct },
            false
          )
        ).filter((s) => !s.pending);
        if (signals.length === 0) continue;
        const latest = signals[signals.length - 1];
        const lastIdx = chart.candles.length - 1;
        const fresh = lastIdx - latest.barIndex <= 2; // 확정 지연 감안 최근 2봉만
        const lastNotified = alerts.lastCrossTime[w.symbol] ?? 0;
        if (fresh && latest.time > lastNotified) {
          alerts.lastCrossTime[w.symbol] = latest.time;
          const golden = latest.direction === "golden";
          notifications.push({
            title: `${golden ? "🔺 골든크로스" : "🔻 데드크로스"} · ${w.name}`,
            body: `${latest.pair.fastLabel}×${latest.pair.slowLabel} 이동평균 ${golden ? "상향" : "하향"} 교차 (일봉 확정)`,
            url: `/stock/${encodeURIComponent(w.symbol)}`,
          });
        }
      }
    }

    generated += notifications.length;
    if (notifications.length > 0) {
      let delivered = false;
      for (const n of notifications) {
        if (await sendPush(device, n)) {
          delivered = true;
          sent++;
        }
      }
      // 발송 상태 저장 (구독 만료로 기기가 삭제됐으면 저장 생략)
      if (delivered) {
        await saveDevice({ ...device, alerts }).catch(() => {});
      }
    }
  }

  return NextResponse.json({
    ok: true,
    mode,
    devices: devices.length,
    symbols: symbols.size,
    generated,
    sent,
  });
}
