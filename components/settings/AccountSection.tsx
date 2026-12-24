"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { getSyncStatus, subscribeSyncStatus, type SyncStatus } from "@/lib/storage/sync";

// 설정 > 계정: 로그인 상태, 아이디·비밀번호 정하기/바꾸기, 로그아웃.
// 비밀번호는 이 화면 상태에만 잠깐 있고, 보낸 뒤 바로 지운다 (브라우저 저장소에 남기지 않음).

const SYNC_OFF: SyncStatus = { state: "off" };
const hhmm = (t?: number) => (t ? new Date(t).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "");

type Me = { id: string; name: string; loginId: string | null; role: "admin" | "user"; hasPassword: boolean; kakaoLinked: boolean; guest?: boolean };

export default function AccountSection({ onToast }: { onToast: (m: string) => void }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined); // undefined = 불러오는 중
  const [editing, setEditing] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [loginId, setLoginId] = useState("");
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((b: { account: Me | null }) => {
        if (cancelled) return;
        setMe(b.account);
        setLoginId(b.account?.loginId ?? "");
      })
      .catch(() => !cancelled && setMe(null));
    return () => {
      cancelled = true;
    };
  }, []);

  const clearPw = () => {
    setCur("");
    setPw("");
    setPw2("");
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !me) return;
    if (pw !== pw2) return setErr("새 비밀번호가 서로 달라요");
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/auth/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginId, newPassword: pw, currentPassword: cur, forgot }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return setErr(body?.error?.message ?? "저장하지 못했어요");
      setMe({ ...me, loginId: body.loginId, hasPassword: true });
      setEditing(false);
      setForgot(false);
      onToast("아이디·비밀번호를 저장했어요. 다른 기기는 로그아웃돼요.");
    } finally {
      clearPw();
      setBusy(false);
    }
  }

  async function logout(all: boolean) {
    if (all && !window.confirm("이 계정으로 로그인한 모든 기기에서 로그아웃할까요?")) return;
    await fetch("/api/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all }) });
    window.location.replace("/login");
  }

  if (me === undefined) return <div className="mt-2 h-16 animate-pulse rounded-2xl bg-surface" />;

  if (me?.guest) {
    return (
      <div className="mt-2 rounded-2xl bg-surface p-4">
        <div className="text-[15px] font-semibold">게스트로 체험 중이에요</div>
        <p className="mt-0.5 text-[12px] leading-relaxed text-tertiary">관심종목과 설정은 이 기기에만 잠깐 남아요. 실험실·모의 계좌·리포트는 체험이 끝나면 지워져요.</p>
      </div>
    );
  }

  if (me === null) {
    return (
      <div className="mt-2 flex items-center justify-between rounded-2xl bg-surface p-4">
        <div>
          <div className="text-[15px]">로그인하지 않았어요</div>
          <p className="mt-0.5 text-[12px] text-tertiary">로그인하면 계정별로 정보를 관리할 수 있어요</p>
        </div>
        <a href="/login?next=/settings" className="h-9 shrink-0 rounded-full bg-accent px-4 pt-[9px] text-[13px] font-semibold text-white">
          로그인
        </a>
      </div>
    );
  }

  const field = "h-11 w-full rounded-xl bg-base px-3.5 text-[14px] outline-none placeholder:text-tertiary";
  return (
    <div className="mt-2 rounded-2xl bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-semibold">
            {me.name}
            {me.role === "admin" && <span className="ml-1.5 rounded-full bg-base px-2 py-0.5 text-[11px] font-normal text-tertiary">관리자</span>}
          </div>
          <p className="mt-0.5 text-[12px] text-tertiary">
            {me.loginId ? `아이디 ${me.loginId}` : "아이디·비밀번호 아직 없음"}
            {me.kakaoLinked ? " · 카카오 연결됨" : ""}
          </p>
          <SyncLine />
        </div>
        {!editing && (
          <button onClick={() => setEditing(true)} className="h-9 shrink-0 rounded-full bg-fill px-4 text-[13px] font-semibold text-primary">
            {me.hasPassword ? "바꾸기" : "아이디·비밀번호 정하기"}
          </button>
        )}
      </div>

      {editing && (
        <form onSubmit={save} className="mt-3 space-y-2 border-t border-subtle pt-3">
          <input value={loginId} onChange={(e) => setLoginId(e.target.value)} placeholder="아이디 (영문 소문자·숫자 4~20자)" autoComplete="username" autoCapitalize="none" spellCheck={false} className={field} />
          {me.hasPassword && !forgot && (
            <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} placeholder="현재 비밀번호" autoComplete="current-password" className={field} />
          )}
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="새 비밀번호 (8자 이상, 글자+숫자)" autoComplete="new-password" className={field} />
          <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="새 비밀번호 한 번 더" autoComplete="new-password" className={field} />
          {me.hasPassword && me.kakaoLinked && (
            <label className="flex items-center gap-2 px-1 text-[12px] text-tertiary">
              <input type="checkbox" checked={forgot} onChange={(e) => setForgot(e.target.checked)} />
              현재 비밀번호를 잊었어요 (카카오로 로그인한 뒤 10분 안에만)
            </label>
          )}
          {err && <p className="px-1 text-[12px] text-down">{err}</p>}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={() => { setEditing(false); setErr(null); clearPw(); }} className="h-10 flex-1 rounded-xl bg-base text-[13px] font-semibold text-secondary">
              취소
            </button>
            <button type="submit" disabled={busy} className="h-10 flex-1 rounded-xl bg-accent text-[13px] font-bold text-white disabled:opacity-50">
              {busy ? "저장 중…" : "저장"}
            </button>
          </div>
        </form>
      )}

      <div className="mt-3 flex gap-2 border-t border-subtle pt-3">
        <button onClick={() => logout(false)} className="h-9 flex-1 rounded-xl bg-base text-[13px] font-semibold text-secondary">
          로그아웃
        </button>
        <button onClick={() => logout(true)} className="h-9 flex-1 rounded-xl bg-base text-[13px] text-tertiary">
          모든 기기에서 로그아웃
        </button>
      </div>
    </div>
  );
}

/** 관심종목·진입가·설정이 계정에 저장되는지 한 줄 표시 */
function SyncLine() {
  const st = useSyncExternalStore(subscribeSyncStatus, getSyncStatus, () => SYNC_OFF);
  const text =
    st.state === "ok"
      ? `관심종목·진입가·설정이 계정에 저장돼요${st.at ? ` · ${hhmm(st.at)} 맞춤` : ""}`
      : st.state === "syncing"
        ? "계정과 맞추는 중…"
        : st.state === "error"
          ? "계정에 저장하지 못했어요 — 인터넷이 되면 다시 올려요"
          : null;
  return text ? <p className="mt-0.5 text-[12px] text-tertiary">{text}</p> : null;
}
