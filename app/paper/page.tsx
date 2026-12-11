"use client";
// 모의 계좌 — 가상 1억으로 사고팔기 (주문은 종목 화면 [가상 매수], 체결은 다음 거래일 시가, 저녁 정산)
import PaperAccount from "@/components/paper/PaperAccount";

export default function PaperPage() {
  return (
    <main>
      <div className="px-5 pt-6">
        <h1 className="text-2xl font-bold">모의 계좌</h1>
        <p className="mt-1 text-[13.5px] text-secondary">가상 돈으로 사고팔아 보고, 코스피와 비교해요.</p>
      </div>
      <PaperAccount />
    </main>
  );
}
