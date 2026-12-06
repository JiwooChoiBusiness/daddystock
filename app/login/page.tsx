import LoginForm from "@/components/auth/LoginForm";

export const metadata = { title: "로그인 · 추세 대시보드" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  return <LoginForm next={one(sp.next) ?? "/"} error={one(sp.error) ?? null} />;
}
