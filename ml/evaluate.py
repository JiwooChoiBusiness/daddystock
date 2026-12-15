"""평가 지표 (모두 '같은 날 종목 간 비교' 기준)."""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

from common import COST


def daily_auc(df: pd.DataFrame, score: str, y: str) -> float:
    vals = []
    for _, g in df.dropna(subset=[score, y]).groupby("date"):
        if g[y].nunique() == 2:
            vals.append(roc_auc_score(g[y], g[score]))
    return float(np.mean(vals)) if vals else np.nan


def ic(df: pd.DataFrame, score: str, target: str, step: int = 5) -> tuple[float, float]:
    """정보계수: 날짜별 순위상관 평균과 t값. 라벨 기간이 겹치지 않게 step일마다 표본."""
    per = df.dropna(subset=[score, target]).groupby("date").apply(lambda g: g[score].rank().corr(g[target].rank()), include_groups=False).dropna()
    nonover = per.iloc[::step]
    t = nonover.mean() / (nonover.std(ddof=1) / np.sqrt(len(nonover))) if len(nonover) > 2 else np.nan
    return float(per.mean()), float(t)


def decile_means(df: pd.DataFrame, score: str, target: str, q: float = 0.1, bottom: bool = False) -> pd.Series:
    """예측일 전체 점수로 명단을 고정하고 결과 없는 종목만 평균에서 제외한다."""
    def per_day(g):
        k = max(1, int(len(g) * q))
        cohort = g.nsmallest(k, score) if bottom else g.nlargest(k, score)
        return cohort[target].mean()
    return df.dropna(subset=[score]).groupby("date").apply(per_day, include_groups=False).dropna()


def top_decile(df: pd.DataFrame, score: str, target: str, q: float = 0.1, step: int = 5) -> dict:
    """날마다 점수 상위 q 종목의 평균 초과수익 (날짜 평균), 비용 차감, 겹치지 않는 표본 t값"""
    per = decile_means(df, score, target, q)
    nonover = per.iloc[::step]
    t = nonover.mean() / (nonover.std(ddof=1) / np.sqrt(len(nonover))) if len(nonover) > 2 else np.nan
    return {"top_xs": float(per.mean()), "top_xs_net": float(per.mean() - COST), "top_t": float(t), "top_hit": float((per > 0).mean())}


def calibration(df: pd.DataFrame, prob: str, y: str, bins: int = 10) -> pd.DataFrame:
    b = pd.qcut(df[prob], bins, labels=False, duplicates="drop")
    return df.groupby(b).agg(예측=(prob, "mean"), 실제=(y, "mean"), 건수=(y, "size"))
