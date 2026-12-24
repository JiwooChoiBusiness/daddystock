"use client";

import { useState } from "react";
import { startGuest } from "@/lib/auth/guestClient";

// 로그인 화면: 게스트 3분 체험(신규 가입 없음) · 아이디·비밀번호 · 카카오(등록된 사람만). 비밀번호는 이 화면 상태에만 잠깐 있고 저장하지 않는다.

const ERRORS: Record<string, string> = {
  "guest-end": "3분 체험이 끝났어요. 둘러봐 주셔서 고마워요.",
  kakao: "카카오 로그인에 실패했어요. 다시 시도해 주세요.",
  "kakao-denied": "카카오 로그인을 취소했어요.",
  "kakao-no-account": "등록되지 않은 카카오 계정이에요. 신규 가입이 막혀있어서, 처음이시면 아래 '게스트로 3분 체험하기'를 눌러 주세요.",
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

  async function guest() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const fail = await startGuest();
    if (fail) {
      setMsg(fail);
      setBusy(false);
      return;
    }
    window.location.replace(target); // 새로 열어야 게스트 저장 공간으로 시작함
  }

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
      <p className="mt-1 text-[14px] text-secondary">처음 오셨으면 게스트로 들어와 주세요</p>
      {msg && (
        <p role="alert" className="mt-4 rounded-xl bg-surface px-4 py-3 text-[13.5px] leading-relaxed">
          {msg}
        </p>
      )}

      <button onClick={guest} disabled={busy} className="mt-6 w-full rounded-xl bg-accent px-4 py-3 text-white disabled:opacity-50">
        <span className="block text-[16px] font-bold">게스트로 3분 체험하기</span>
        <span className="mt-0.5 block text-[12.5px]">(신규 가입이 막혀있어요)</span>
      </button>
      <p className="mt-2.5 px-1 text-[12px] leading-relaxed text-tertiary">
        투자 권유가 아니에요. 체험 중 하신 질문은 90일 동안 보관돼요. 시세는 한국거래소 통계정보예요.
      </p>

      <div className="mt-8 flex items-center gap-3 text-[12px] text-tertiary">
        <div className="h-px flex-1 bg-subtle" />
        등록된 분만 로그인
        <div className="h-px flex-1 bg-subtle" />
      </div>

      <form onSubmit={submit} className="mt-6 space-y-2.5">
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
        <button type="submit" disabled={busy} className="h-12 w-full rounded-xl bg-fill text-[15px] font-bold text-primary disabled:opacity-50">
          {busy ? "확인 중…" : "로그인"}
        </button>
      </form>

      <a
        href={`/api/auth/kakao?next=${encodeURIComponent(target)}`}
        className="mt-2.5 flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[15px] font-bold"
        style={{ background: "#FEE500", color: "#191919" }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="currentColor">
          <path d="M12 3C6.5 3 2 6.6 2 11c0 2.8 1.9 5.3 4.7 6.7l-1 3.6c-.1.4.3.7.6.5l4.2-2.8c.5.1 1 .1 1.5.1 5.5 0 10-3.6 10-8S17.5 3 12 3z" />
        </svg>
        카카오로 로그인
      </a>
      <p className="mt-6 text-center text-[12px] leading-relaxed text-tertiary">
        카카오 로그인은 이미 등록된 분만 돼요. 아이디와 비밀번호는 로그인한 뒤 설정에서 정할 수 있어요.
      </p>
    </main>
  );
}
