"use client";
// 관리자 화면 — 누가 무엇을 했는지 (데이터 비서·리포트·실험실·모의 계좌·가격 알림·저장소). 관리자 계정만
import AdminDashboard from "@/components/admin/AdminDashboard";

export default function AdminPage() {
  return (
    <main>
      <div className="px-5 pt-6">
        <h1 className="text-2xl font-bold">관리자</h1>
        <p className="mt-1 text-[13.5px] text-secondary">누가 언제 무엇을 했는지 모아 봐요. 관리자만 보여요.</p>
      </div>
      <AdminDashboard />
    </main>
  );
}
