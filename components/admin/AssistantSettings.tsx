"use client";
// 관리자 'AI 분석 설정' — GET/PUT /api/admin/assistant-settings. 분석 변수(정수 범위)는 고칠 수 있고, 분석 기법·공식은 서버에서 관리(읽기 전용)
// 저장은 항상 전체 values + 현재 settings.version. 409 = 다른 관리자가 먼저 고침 → 최신 설정을 다시 불러오게
import { useCallback, useEffect, useState } from "react";

type Field = { label: string; min: number; max: number; unit: string; initial: number };
type Values = Record<string, number>;
type Method = { id: string; mode: "analysis" | "strategy"; title: string; fields: readonly string[]; formula: string; guide: string };
interface View {
  settings: { version: number; updatedAt: number | null; values: Values };
  editable: boolean;
  fields: Record<string, Field>;
  defaults: Values;
  methods: Method[];
  methodVersion: number;
  roundTripCostPct: number;
}

const MODE = { analysis: "종합 분석", strategy: "전략 검증" } as const;
const stamp = (t: number) => {
  const d = new Date(t + 9 * 3600_000);
  return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(d.getUTCDate()).padStart(2, "0")} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

/** 입력 글 → 정수 (범위 밖·소수·빈칸이면 이유) */
function check(raw: string, f: Field): { ok: true; n: number } | { ok: false; why: string } {
  if (!/^-?\d+$/.test(raw.trim())) return { ok: false, why: "정수로 적어 주세요" };
  const n = Number(raw.trim());
  if (n < f.min || n > f.max) return { ok: false, why: `${f.min}~${f.max}${f.unit} 사이로 적어 주세요` };
  return { ok: true, n };
}

export default function AssistantSettings() {
  const [view, setView] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; reload?: boolean } | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const apply = (v: View) => {
    setView(v);
    setForm(Object.fromEntries(Object.keys(v.fields).map((k) => [k, String(v.settings.values[k] ?? v.defaults[k] ?? "")])));
  };
  const load = useCallback(async () => {
    setErr(null);
    const r = await fetch("/api/admin/assistant-settings", { cache: "no-store" }).catch(() => null);
    const b = r ? await r.json().catch(() => null) : null;
    if (!r?.ok || !b?.settings) return setErr(b?.error?.message ?? "분석 설정을 불러오지 못했어요.");
    apply(b as View);
  }, []);
  useEffect(() => {
    let alive = true;
    fetch("/api/admin/assistant-settings", { cache: "no-store" })
      .then(async (r) => ({ ok: r.ok, b: await r.json().catch(() => null) }))
      .then(({ ok, b }) => {
        if (!alive) return;
        if (!ok || !b?.settings) setErr(b?.error?.message ?? "분석 설정을 불러오지 못했어요.");
        else apply(b as View);
      })
      .catch(() => alive && setErr("분석 설정을 불러오지 못했어요."));
    return () => {
      alive = false;
    };
  }, []);

  if (err)
    return (
      <div className="rounded-xl bg-surface p-3 text-[13px] text-secondary">
        {err}{" "}
        <button onClick={() => void load()} className="font-semibold text-accent">
          다시 불러오기
        </button>
      </div>
    );
  if (!view) return <p className="py-6 text-center text-[13px] text-tertiary">불러오는 중…</p>;

  const keys = Object.keys(view.fields);
  const checks = Object.fromEntries(keys.map((k) => [k, check(form[k] ?? "", view.fields[k])]));
  const allOk = keys.every((k) => checks[k].ok);
  const changed = keys.some((k) => checks[k].ok && (checks[k] as { n: number }).n !== view.settings.values[k]) || keys.some((k) => !checks[k].ok);
  const isDefault = keys.every((k) => form[k] === String(view.defaults[k]));

  async function save() {
    if (!view || !allOk || busy) return;
    setBusy(true);
    setMsg(null);
    const values = Object.fromEntries(keys.map((k) => [k, (checks[k] as { n: number }).n]));
    const r = await fetch("/api/admin/assistant-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: view.settings.version, values }),
    }).catch(() => null);
    const b = r ? await r.json().catch(() => null) : null;
    setBusy(false);
    if (r?.ok && b?.settings) {
      apply(b as View);
      setMsg({ ok: true, text: `저장했어요 · 설정 버전 ${b.settings.version}. 다음 질문부터 적용돼요.` });
    } else if (r?.status === 409) {
      setMsg({ ok: false, text: "다른 관리자가 먼저 설정을 바꿨어요. 최신 설정을 다시 불러온 뒤 고쳐 주세요.", reload: true });
    } else {
      setMsg({ ok: false, text: b?.error?.message ?? "저장하지 못했어요. 잠시 뒤 다시 해 주세요." });
    }
  }

  return (
    <div className="space-y-5">
      <section>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[14px] font-bold">분석 변수</h3>
          <span className="text-[11.5px] text-tertiary">
            설정 버전 {view.settings.version}
            {view.settings.updatedAt ? ` · ${stamp(view.settings.updatedAt)} 변경` : " · 기본값 (저장한 적 없음)"}
          </span>
        </div>
        {!view.editable && <p className="mt-1 rounded-lg bg-surface px-3 py-2 text-[12px] text-secondary">설정 저장소를 쓸 수 없어 읽기 전용이에요.</p>}
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {keys.map((k) => {
            const f = view.fields[k];
            const c = checks[k];
            const id = `as-${k}`;
            return (
              <div key={k} className="rounded-xl bg-surface p-3">
                <label htmlFor={id} className="block text-[13px] font-semibold text-primary">
                  {f.label}
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    id={id}
                    inputMode="numeric"
                    value={form[k] ?? ""}
                    disabled={!view.editable || busy}
                    onChange={(e) => {
                      setForm({ ...form, [k]: e.target.value });
                      setMsg(null);
                    }}
                    aria-invalid={!c.ok}
                    aria-describedby={`${id}-hint`}
                    className={`tabular h-10 w-24 rounded-lg bg-base px-3 text-[15px] outline-none disabled:opacity-60 ${c.ok ? "" : "ring-1 ring-[var(--down)]"}`}
                  />
                  <span className="text-[13px] text-secondary">{f.unit}</span>
                </div>
                <div id={`${id}-hint`} className={`mt-1 text-[11.5px] ${c.ok ? "text-tertiary" : "text-down"}`}>
                  {c.ok ? `${f.min}~${f.max}${f.unit} · 기본 ${view.defaults[k] ?? f.initial}${f.unit}` : c.why}
                </div>
              </div>
            );
          })}
        </div>
        {view.editable && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || isDefault}
              onClick={() => {
                setForm(Object.fromEntries(keys.map((k) => [k, String(view.defaults[k])])));
                setMsg({ ok: true, text: "기본값으로 채웠어요. 저장해야 적용돼요." });
              }}
              className="h-10 rounded-xl bg-surface px-4 text-[13.5px] font-semibold text-secondary disabled:opacity-40"
            >
              기본값으로 되돌리기
            </button>
            <button type="button" disabled={busy || !allOk || !changed} onClick={() => void save()} className="h-10 rounded-xl bg-accent px-4 text-[13.5px] font-bold text-white disabled:opacity-40">
              {busy ? "저장하는 중…" : "변경 사항 저장"}
            </button>
          </div>
        )}
        {msg && (
          <p role="status" className={`mt-2 text-[12.5px] ${msg.ok ? "text-accent" : "text-down"}`}>
            {msg.text}{" "}
            {msg.reload && (
              <button
                type="button"
                onClick={() => {
                  setMsg(null);
                  void load();
                }}
                className="font-semibold text-accent underline"
              >
                최신 설정 불러오기
              </button>
            )}
          </p>
        )}
        <p className="mt-2 text-[11.5px] text-tertiary">
          전략 검증 거래비용은 왕복 {view.roundTripCostPct}%로 고정이에요 (실험실과 같음).
        </p>
      </section>

      <section>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[14px] font-bold">분석 기법과 통계 지식</h3>
          <span className="text-[11.5px] text-tertiary">기법 버전 {view.methodVersion} · 읽기 전용</span>
        </div>
        <p className="mt-1 text-[12px] text-tertiary">AI가 답할 때 따르는 계산 공식과 해석 원칙이에요. 서버에서 관리해요.</p>
        <ul className="mt-2 divide-y divide-[var(--border-subtle)] rounded-xl bg-surface">
          {view.methods.map((m) => {
            const on = open === m.id;
            return (
              <li key={m.id}>
                <button type="button" onClick={() => setOpen(on ? null : m.id)} aria-expanded={on} className="flex w-full items-center gap-2 px-3 py-3 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-semibold text-primary">{m.title}</span>
                    <span className="block text-[11.5px] text-tertiary">{MODE[m.mode] ?? m.mode}</span>
                  </span>
                  <span className={`shrink-0 text-[15px] text-tertiary transition-transform ${on ? "rotate-90" : ""}`} aria-hidden>
                    ›
                  </span>
                </button>
                {on && (
                  <div className="space-y-2 px-3 pb-3 text-[12.5px] leading-relaxed">
                    <div>
                      <div className="text-[11.5px] font-semibold text-tertiary">계산 공식</div>
                      <div className="rounded-lg bg-base px-2.5 py-2 text-primary">{m.formula}</div>
                    </div>
                    <div>
                      <div className="text-[11.5px] font-semibold text-tertiary">분석·해석 원칙</div>
                      <div className="text-secondary">{m.guide}</div>
                    </div>
                    <div>
                      <div className="text-[11.5px] font-semibold text-tertiary">관련 설정</div>
                      {m.fields.length ? (
                        <div className="flex flex-wrap gap-1.5">
                          {m.fields.map((k) => (
                            <span key={k} className="rounded-full bg-base px-2 py-0.5 text-secondary">
                              {view.fields[k]?.label ?? k} {view.settings.values[k] ?? "?"}
                              {view.fields[k]?.unit ?? ""}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <div className="text-tertiary">없음</div>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
