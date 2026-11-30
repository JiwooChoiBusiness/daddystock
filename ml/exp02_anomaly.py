"""2·3단계: 이상 거래 감지 — v1 통계(평소 대비 강도) vs v2 Isolation Forest (워크포워드).

공정 비교: 두 방식 모두 '그날 점수 상위 1%' 종목을 이상 거래로 보고, 이후 5·20일 시장 대비 초과수익을 비교.
Isolation Forest는 각 검증 구간 이전 데이터로만 학습 (봉인 구간 제외).
결과: reports/02_anomaly.md
"""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest

from cv import walk_forward
from common import ROOT
from dataset import load

IF_COLS = ["z_value", "z_range", "z_absret", "z_ind", "z_frg", "z_inst", "ret_1", "gap", "body", "value_ratio"]


def top_share(df: pd.DataFrame, score: str, q: float) -> pd.Series:
    """날마다 점수 상위 q 비율이면 True"""
    r = df.groupby("date")[score].rank(pct=True, ascending=False)
    return r <= q


def stats(ev: pd.DataFrame) -> dict:
    out = {"건수": len(ev)}
    for h in (5, 20):
        daily = ev.groupby("date")[f"xs_{h}"].mean().dropna()
        nonover = daily.iloc[::h]
        out[f"xs{h}"] = daily.mean()
        out[f"t{h}"] = nonover.mean() / (nonover.std(ddof=1) / np.sqrt(len(nonover))) if len(nonover) > 2 else np.nan
        out[f"up{h}"] = (ev[f"fwd_{h}"] > 0).mean()
    return out


def row(name: str, s: dict) -> str:
    return (f"| {name} | {s['건수']:,} | {s['xs5'] * 100:+.2f}% | {s['t5']:.1f} | {s['up5'] * 100:.0f}% | "
            f"{s['xs20'] * 100:+.2f}% | {s['t20']:.1f} |")


def main() -> None:
    df, lb = load()
    df = df.dropna(subset=["xs_5"])
    cols = [c for c in IF_COLS if c in df]

    # v2: Isolation Forest — 검증 구간마다 이전 데이터로만 학습
    df["if_score"] = np.nan
    for k, (tr_d, va_d) in enumerate(walk_forward(df["date"], horizon=20)):
        tr = df[df["date"].isin(tr_d)][cols].dropna()
        tr = tr.sample(min(len(tr), 300_000), random_state=k)
        iso = IsolationForest(n_estimators=200, random_state=k, n_jobs=-1).fit(tr)
        va_idx = df.index[df["date"].isin(va_d)]
        X = df.loc[va_idx, cols]
        ok = X.notna().all(axis=1)
        df.loc[va_idx[ok], "if_score"] = -iso.score_samples(X[ok])  # 클수록 이상
        print(f"fold {k}: 검증 {va_d[0]:%Y-%m-%d}~{va_d[-1]:%Y-%m-%d}", flush=True)
    ev = df.dropna(subset=["if_score", "anomaly_stat"])  # 두 방식 모두 점수가 있는 같은 기간만 비교

    lines = ["# 2·3단계: 이상 거래 감지", "", f"- 생성: {dt.datetime.now():%Y-%m-%d %H:%M} · 비교 기간 {ev['date'].min():%Y-%m-%d}~{ev['date'].max():%Y-%m-%d} (봉인 {lb:%Y-%m-%d}~ 미사용)",
             "- v1 통계: 거래대금·변동폭·등락폭·투자자별 순매수 강도가 직전 20일 중앙값에서 몇 MAD 벗어났는지의 최댓값",
             f"- v2 Isolation Forest: {', '.join(cols)} 를 한꺼번에 본 비지도 이상 점수 (검증 구간 이전으로만 학습)",
             "- 이상 거래 = 그날 점수 상위 1% · 초과 = 같은 날 대상 평균 대비 · t는 겹치지 않는 표본", "",
             "| 구분 | 건수 | 5일 초과 | t | 5일 상승비율 | 20일 초과 | t |", "|---|---:|---:|---:|---:|---:|---:|",
             row("(기준) 같은 기간 전 종목", stats(ev))]
    for name, score in (("v1 통계", "anomaly_stat"), ("v2 Isolation Forest", "if_score")):
        top = ev[top_share(ev, score, 0.01)]
        lines.append(row(f"{name} 상위 1%", stats(top)))
        lines.append(row(f"　└ 그날 상승", stats(top[top["ret_1"] > 0])))
        lines.append(row(f"　└ 그날 하락", stats(top[top["ret_1"] < 0])))
    # 겹침: 두 방식이 같은 종목을 고르는지
    a = top_share(ev, "anomaly_stat", 0.01); b = top_share(ev, "if_score", 0.01)
    lines += ["", f"- 두 방식이 함께 고른 비율: {(a & b).sum() / max(1, a.sum()) * 100:.0f}% (v1 상위 1% 중 v2도 상위 1%)"]

    # 개별 이상 신호 (v1 구성 요소별, 4 MAD 이상)
    lines += ["", "## 구성 요소별 (평소 대비 4 MAD 이상)", "", "| 신호 | 건수 | 5일 초과 | t | 5일 상승비율 | 20일 초과 | t |", "|---|---:|---:|---:|---:|---:|---:|"]
    labels = {"z_value": "거래대금 급증", "z_range": "변동폭 급증", "z_frg": "외국인 순매수 이상(+)", "z_inst": "기관 순매수 이상(+)", "z_ind": "개인 순매수 이상(+)"}
    for c, name in labels.items():
        if c in ev:
            lines.append(row(name, stats(ev[ev[c] >= 4])))
    for c, name in (("z_frg", "외국인 순매도 이상(−)"), ("z_inst", "기관 순매도 이상(−)"), ("z_ind", "개인 순매도 이상(−)")):
        if c in ev:
            lines.append(row(name, stats(ev[ev[c] <= -4])))
    out = ROOT / "reports" / "02_anomaly.md"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"저장: {out}")


if __name__ == "__main__":
    main()
