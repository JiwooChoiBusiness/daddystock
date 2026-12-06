"use client";

import { useState } from "react";

// 로그인 화면: 아이디·비밀번호 또는 카카오. 비밀번호는 이 화면 상태에만 잠깐 있고 저장하지 않는다.

const ERRORS: Record<string, string> = {
  kakao: "카카오 로그인에 실패했어요. 다시 시도해 주세요.",
  "kakao-denied": "카카오 로그인을 취소했어요.",
  "kakao-no-account": "이 카카오 계정으로 만든 계정이 없어요. 관리자에게 문의해 주세요.",
  "kakao-not-configured": "카카오 로그인이 아직 설정되지 않았어요.",
  inactive: "사용이 중지된 계정이에요.",
  "not-configured": "로그인 설정이 아직 안 됐어요.",
};

/** 우리 사이트 안의 경로만 (외부 주소로 튕기지 않게) */
const safe = (v: string) => (v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : "/");

export default function LoginForm({ next, error }: { next: string; error: string | null }) {
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(error ? (ERRORS[error] ?? "로그인에 실패했어요.") : null);
  const target = safe(next);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!loginId.trim() || !password) {
      setMsg("아이디와 비밀번호를 입력해 주세요.");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginId, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPassword("");
        setMsg(body?.error?.message ?? "로그인에 실패했어요.");
        return;
      }
      window.location.replace(target);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col justify-center px-6 pb-16">
      <h1 className="text-[26px] font-bold">추세 대시보드</h1>
      <p className="mt-1 text-[14px] text-secondary">로그인하고 이용해 주세요</p>

      <form onSubmit={submit} className="mt-8 space-y-2.5">
        <input
          value={loginId}
          onChange={(e) => setLoginId(e.target.value)}
          placeholder="아이디"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          className="h-12 w-full rounded-xl bg-surface px-4 text-[15px] outline-none placeholder:text-tertiary"
        />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="비밀번호"
          autoComplete="current-password"
          className="h-12 w-full rounded-xl bg-surface px-4 text-[15px] outline-none placeholder:text-tertiary"
        />
        {msg && <p className="px-1 text-[13px] text-down">{msg}</p>}
        <button type="submit" disabled={busy} className="h-12 w-full rounded-xl bg-accent text-[15px] font-bold text-white disabled:opacity-50">
          {busy ? "확인 중…" : "로그인"}
        </button>
      </form>

      <div className="my-6 flex items-center gap-3 text-[12px] text-tertiary">
        <div className="h-px flex-1 bg-subtle" />
        또는
        <div className="h-px flex-1 bg-subtle" />
      </div>

      <a
        href={`/api/auth/kakao?next=${encodeURIComponent(target)}`}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[15px] font-bold"
        style={{ background: "#FEE500", color: "#191919" }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="currentColor">
          <path d="M12 3C6.5 3 2 6.6 2 11c0 2.8 1.9 5.3 4.7 6.7l-1 3.6c-.1.4.3.7.6.5l4.2-2.8c.5.1 1 .1 1.5.1 5.5 0 10-3.6 10-8S17.5 3 12 3z" />
        </svg>
        카카오로 로그인
      </a>
      <p className="mt-6 text-center text-[12px] leading-relaxed text-tertiary">
        처음이시면 카카오로 로그인한 뒤, 설정에서 아이디와 비밀번호를 정할 수 있어요.
      </p>
    </main>
  );
}
