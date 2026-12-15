"""1단계: 신호 뒤 성과 통계 (봉인 구간 제외한 연구 기간만).

신호는 t일 장 마감 후 확인 → t+1 시가 매수 → t+h 종가 매도.
비교 기준: 같은 날 연구 대상 전 종목 평균 (초과수익 xs_h).
날짜별로 몰리는 신호의 착시를 막기 위해 '날짜 평균 → 날짜들 사이 t값'(Fama-MacBeth식)으로 유의성 계산.
결과: reports/01_signal_stats.md
"""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd

from common import COST, DATA, ROOT, lockbox_start, research_universe
from features import flow_features, labels, price_features

H = (1, 5, 20)


def load():
    p = pd.read_parquet(DATA / "prices.parquet")
    lb = lockbox_start(p["date"].max())
    p = p[p["date"] < lb].copy()
    feat = price_features(p).merge(labels(p, H), on=["date", "code"])
    feat = feat.merge(p[["date", "code", "name", "value"]], on=["date", "code"])
    fpath = DATA / "flows.parquet"
    if fpath.exists():
        feat = feat.merge(flow_features(pd.read_parquet(fpath), p), on=["date", "code"], how="left")
    feat = feat[research_universe(feat)].copy()
    # 시장 기준선은 연구 대상 종목 안에서 다시 계산 (대상 밖 종목이 기준을 흔들지 않게)
    for h in H:
        feat[f"xs_{h}"] = feat[f"fwd_{h}"] - feat.groupby("date")[f"fwd_{h}"].transform("mean")
    return feat, lb


def signals(f: pd.DataFrame) -> dict[str, pd.Series]:
    ma5 = f["ma_gap_5"]; ma20 = f["ma_gap_20"]
    s: dict[str, pd.Series] = {}
    # 반등 패턴 (기본 -5%) + 기준 변형
    s["반등 패턴 (첫날 -5% 하락)"] = f["reversal"] == 1
    for n in (2, 3, 4, 5):
        s[f"{n}일 연속 상승"] = f["streak"] == n  # 정확히 n일째 (중복 집계 방지)
        s[f"{n}일 연속 하락"] = f["streak"] == -n
    # 골든/데드크로스(5·20일선): 수정 종가 기준 MA5-MA20 부호 전환
    diff = (1 + ma5).rdiv(1) - (1 + ma20).rdiv(1)  # MA5/C - MA20/C 부호 = MA5-MA20 부호
    prev = diff.groupby(f["code"]).shift(1)
    s["골든크로스 (5·20일선)"] = (prev < 0) & (diff > 0)
    s["데드크로스 (5·20일선)"] = (prev > 0) & (diff < 0)
    # 거래대금 급증
    s["거래대금 평소 3배+ & 상승"] = (f["value_ratio"] >= np.log(3)) & (f["ret_1"] > 0)
    s["거래대금 평소 3배+ & 하락"] = (f["value_ratio"] >= np.log(3)) & (f["ret_1"] < 0)
    # 수급 연속 (데이터 있을 때만)
    if "frg_streak" in f:
        for inv, lab in (("frg", "외국인"), ("inst", "기관"), ("ind", "개인")):
            for n in (3, 5):
                s[f"{lab} {n}일 연속 순매수"] = f[f"{inv}_streak"] == n
                s[f"{lab} {n}일 연속 순매도"] = f[f"{inv}_streak"] == -n
    return s


def summarize(f: pd.DataFrame, mask: pd.Series) -> dict:
    ev = f[mask.fillna(False)]
    row = {"건수": len(ev), "날짜 수": ev["date"].nunique()}
    for h in H:
        r = ev[f"fwd_{h}"].dropna()
        x = ev[f"xs_{h}"].dropna()
        daily = ev.groupby("date")[f"xs_{h}"].mean().dropna()
        t = daily.mean() / (daily.std(ddof=1) / np.sqrt(len(daily))) if len(daily) > 2 else np.nan
        row[f"{h}일 상승비율"] = (r > 0).mean()
        row[f"{h}일 평균"] = r.mean()
        row[f"{h}일 하위10%"] = r.quantile(0.1) if len(r) else np.nan
        row[f"{h}일 초과(시장대비)"] = daily.mean()  # 날짜별 평균의 평균 (t값과 같은 기준)
        row[f"{h}일 초과(종목평균)"] = x.mean()
        row[f"{h}일 t"] = t
    return row


def pct(v, d=1):
    return "-" if pd.isna(v) else f"{v * 100:+.{d}f}%"


def main() -> None:
    f, lb = load()
    base = summarize(f, pd.Series(True, index=f.index))
    rows = {"(기준) 전 종목 아무 날": base}
    for name, m in signals(f).items():
        rows[name] = summarize(f, m)
    tbl = pd.DataFrame(rows).T

    lines = [
        "# 1단계: 신호 뒤 성과 통계",
        "",
        f"- 생성: {dt.datetime.now():%Y-%m-%d %H:%M} · 연구 기간 {f['date'].min():%Y-%m-%d} ~ {f['date'].max():%Y-%m-%d} (봉인 구간 {lb:%Y-%m-%d}~ 제외)",
        "- 대상: 스팩·우선주·거래정지·거래대금 1억 미만 제외",
        "- 방식: t일 마감 후 신호 → **t+1 시가 매수** → t+h 종가. '초과'는 같은 날 대상 전 종목 평균 대비.",
        f"- 왕복 거래비용 약 {COST * 100:.2f}% 는 아래 수치에 **반영 안 됨** — 초과수익이 이보다 커야 의미.",
        "- 초과·t값: 신호가 뜬 날마다 평균 초과수익을 구한 뒤 날짜들 사이에서 평균·t통계량 (한 날에 몰린 신호가 과대평가되지 않게) (|t|≥2 정도면 우연이 아닐 가능성 높음). 건수 적으면 신뢰 낮음.",
        "",
        "| 신호 | 건수 | 날짜 | 5일 상승비율 | 5일 평균 | 5일 하위10% | 5일 초과 | t | 20일 상승비율 | 20일 초과 | t |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for name, r in tbl.iterrows():
        lines.append(
            f"| {name} | {int(r['건수']):,} | {int(r['날짜 수'])} | {r['5일 상승비율'] * 100:.0f}% | {pct(r['5일 평균'])} | {pct(r['5일 하위10%'])} | "
            f"{pct(r['5일 초과(시장대비)'], 2)} | {r['5일 t']:.1f} | {r['20일 상승비율'] * 100:.0f}% | {pct(r['20일 초과(시장대비)'], 2)} | {r['20일 t']:.1f} |"
        )
    # 연도별 안정성 (5일 초과)
    f["year"] = f["date"].dt.year
    lines += ["", "## 연도별 5일 초과수익 (안정성)", "", "| 신호 | " + " | ".join(str(y) for y in sorted(f["year"].unique())) + " |",
              "|---|" + "---:|" * f["year"].nunique()]
    for name, m in signals(f).items():
        cells = []
        for y in sorted(f["year"].unique()):
            sub = f[(f["year"] == y) & m.fillna(False)]
            cells.append(f"{pct(sub['xs_5'].mean(), 2)} ({len(sub):,})")
        lines.append(f"| {name} | " + " | ".join(cells) + " |")
    out = ROOT / "reports" / "01_signal_stats.md"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"저장: {out}")


if __name__ == "__main__":
    main()
