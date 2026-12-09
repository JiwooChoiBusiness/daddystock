"use client";

import { useEffect, useState } from "react";
import type { InvestorFlowSummary, StockInfo } from "@/lib/stock/info";

interface InfoResponse extends StockInfo {
  disclosures: { date: string; title: string; url: string }[] | null;
}

const won = (v: number) => Math.round(v).toLocaleString("ko-KR");
const md = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6, 8))}`;
const signed = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toLocaleString("ko-KR")}`);
const tone = (v: number | null) => (v == null || v === 0 ? "text-secondary" : v > 0 ? "text-up" : "text-down");

function cap(won: number): string {
  const jo = won / 1e12;
  if (jo >= 1) return `${jo >= 10 ? Math.round(jo) : jo.toFixed(1)}조`;
  return `${Math.round(won / 1e8).toLocaleString("ko-KR")}억`;
}

function streakText(s: number): string {
  if (!s) return "—";
  return `${Math.abs(s)}일 ${s > 0 ? "매수" : "매도"}`;
}

function Card({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="mx-5 mt-2 rounded-2xl bg-surface p-4">
      <h3 className="text-[14px] font-bold">
        {title}
        {note && <span className="ml-1.5 text-[11px] font-normal text-tertiary">{note}</span>}
      </h3>
      {children}
    </div>
  );
}

function FlowRow({ label, f }: { label: string; f: InvestorFlowSummary }) {
  return (
    <tr>
      <td className="py-1.5 text-secondary">{label}</td>
      {[f.today, f.d5, f.d20].map((v, i) => (
        <td key={i} className={`tabular py-1.5 text-right font-semibold ${tone(v)}`}>
          {signed(v)}
        </td>
      ))}
      <td className={`py-1.5 text-right ${f.streak > 0 ? "text-up" : f.streak < 0 ? "text-down" : "text-tertiary"}`}>
        {streakText(f.streak)}
      </td>
    </tr>
  );
}

/** 종목 화면 '종목 정보' 탭 — 국내 종목만. 매일 저녁 모으는 데이터라 장중 실시간은 아님 */
export default function StockInfoTab({ code, mlCard }: { code: string; mlCard?: React.ReactNode }) {
  const [state, setState] = useState<{ code: string; data: InfoResponse | null; error: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/stock/info?code=${code}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: InfoResponse) => alive && setState({ code, data, error: false }))
      .catch(() => alive && setState({ code, data: null, error: true }));
    return () => {
      alive = false;
    };
  }, [code]);

  const loading = !state || state.code !== code;
  if (loading) {
    return (
      <div className="flex flex-col gap-2 px-5 pt-2">
        {[120, 110, 90].map((h) => (
          <div key={h} style={{ height: h }} className="animate-pulse rounded-2xl bg-surface" />
        ))}
      </div>
    );
  }
  const d = state.data;
  if (!d) {
    return (
      <div className="mx-5 mt-2 rounded-2xl bg-surface p-4 text-[13px] text-secondary">
        {state.error ? "종목 정보를 불러오지 못했어요. 잠시 후 다시 열어 주세요." : "이 종목은 정보가 없어요."}
      </div>
    );
  }

  const pos = d.position;
  const co = d.company;
  return (
    <div className="pb-6">
      <p className="px-5 pt-1 text-[12px] text-tertiary">{md(d.basDd)} 장 마감 기준 · 매일 저녁 갱신</p>

      {d.flows && (
        <Card title="수급" note={`순매수 · 억원${d.flows.basDd !== d.basDd ? ` · ${md(d.flows.basDd)} 기준` : ""}`}>
          <table className="mt-2 w-full text-[13px]">
            <thead>
              <tr className="text-[11px] text-tertiary">
                <th className="text-left font-normal" />
                <th className="text-right font-normal">오늘</th>
                <th className="text-right font-normal">5일</th>
                <th className="text-right font-normal">{d.flows.days >= 20 ? "20일" : `${d.flows.days}일`}</th>
                <th className="text-right font-normal">연속</th>
              </tr>
            </thead>
            <tbody>
              <FlowRow label="외국인" f={d.flows.foreign} />
              <FlowRow label="기관" f={d.flows.institution} />
              <FlowRow label="개인" f={d.flows.individual} />
            </tbody>
          </table>
        </Card>
      )}

      {pos && (
        <Card title="지금 위치">
          {pos.hi52 != null && pos.lo52 != null && pos.pct52 != null && (
            <>
              <div className="mt-2 flex justify-between text-[11px] text-tertiary">
                <span>52주 최저 {won(pos.lo52)}</span>
                <span>최고 {won(pos.hi52)}</span>
              </div>
              <div className="relative mt-1.5 h-1.5 rounded-full bg-fill">
                <div className="absolute -top-1 h-3.5 w-1 -translate-x-1/2 rounded-full bg-current" style={{ left: `${pos.pct52}%` }} />
              </div>
              <div className="mt-1.5 text-[13px] text-secondary">
                {pos.pct52 >= 80 ? "최고가에 가까워요" : pos.pct52 <= 20 ? "최저가에 가까워요" : "중간쯤이에요"} (아래에서 {pos.pct52}%)
              </div>
            </>
          )}
          {pos.ma.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {pos.ma.map((m) => (
                <span
                  key={m.period}
                  className={`rounded-lg px-2.5 py-1 text-[12px] font-semibold ${m.above ? "bg-up-bg text-up" : "bg-down-bg text-down"}`}
                >
                  {m.period}일선 {m.above ? "위" : "아래"} <span className="font-normal">{won(m.value)}</span>
                </span>
              ))}
            </div>
          )}
        </Card>
      )}

      {co && (
        <Card title="회사">
          <div className="mt-2 grid grid-cols-3 gap-y-2.5 text-[13px]">
            {(
              [
                ["업종", co.industry ?? "—"],
                ["시가총액", co.mktcap ? cap(co.mktcap) : "—"],
                ["배당수익률", co.dy != null ? `${co.dy}%` : "—"],
                ["PER", co.per != null ? `${co.per}배` : "—"],
                ["PBR", co.pbr != null ? `${co.pbr}배` : "—"],
                ["주당배당", co.dps != null ? `${won(co.dps)}원` : "—"],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="min-w-0">
                <div className="text-[11px] text-tertiary">{k}</div>
                <div className="truncate font-semibold">{v}</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="최근 공시" note="최근 90일">
        {d.disclosures == null ? (
          <p className="mt-2 text-[13px] text-tertiary">공시를 불러오지 못했어요</p>
        ) : d.disclosures.length === 0 ? (
          <p className="mt-2 text-[13px] text-tertiary">최근 90일 동안 공시가 없어요</p>
        ) : (
          <ul className="mt-1.5">
            {d.disclosures.map((x) => (
              <li key={x.url + x.title}>
                <a href={x.url} target="_blank" rel="noreferrer" className="flex items-baseline justify-between gap-3 py-1.5 text-[13px]">
                  <span className="min-w-0 truncate">{x.title}</span>
                  <span className="shrink-0 text-[12px] text-tertiary">{`${Number(x.date.slice(5, 7))}/${Number(x.date.slice(8, 10))}`}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {mlCard}
    </div>
  );
}
