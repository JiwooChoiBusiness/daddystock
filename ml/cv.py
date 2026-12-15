"""시간순 워크포워드 분할 (무작위 분할 금지).

학습: 처음부터 검증 시작 전까지 (확장형). 검증: 이후 val_months개월.
purge: 학습 마지막 날의 라벨(t+1 시가 → t+h 종가)이 검증 기간과 겹치지 않도록 h+1 거래일을 학습에서 뺀다.
"""
from __future__ import annotations

import pandas as pd


def split_evaluation(d: pd.DataFrame, start: pd.Timestamp):
    """시점 이후의 정답을 학습·조기 종료 양쪽에서 제외한다. 평가 종목은 미래 거래 가능 여부로 거르지 않는다."""
    research = d[(d["fwd_end_5"] < start) & d["xs_5"].notna()].copy()
    test = d[(d["date"] >= start) & d["fwd_end_5"].notna()].copy()
    dates = sorted(research["date"].unique())
    cut = dates[int(len(dates) * 0.9)]
    fit = research[research["date"].isin([t for t in dates if t < cut][:-6]) & (research["fwd_end_5"] < cut)]
    es = research[research["date"] >= cut]
    return fit, es, test


def calibration_window(oof: pd.DataFrame, fold: int) -> pd.DataFrame:
    """이전 두 구간 중 이번 구간이 시작되기 전에 5일 결과가 확정된 예측만 사용."""
    start = oof.loc[oof["fold"] == fold, "date"].min()
    prev = oof[oof["fold"].isin([fold - 2, fold - 1]) & (oof["fwd_end_5"] < start)]
    if prev.empty:
        raise ValueError(f"구간 {fold}: 확정된 보정 표본 없음")
    return prev


def walk_forward(dates, horizon: int, val_months: int = 3, min_train_months: int = 12):
    d = pd.Series(sorted(pd.unique(pd.to_datetime(pd.Series(dates)))))
    start = d.iloc[0]
    val_start = (start + pd.DateOffset(months=min_train_months)).normalize()
    while True:
        val_end = val_start + pd.DateOffset(months=val_months)
        val = d[(d >= val_start) & (d < val_end)]
        if len(val) < 10:
            return
        before = d[d < val_start]
        train = before.iloc[: max(0, len(before) - (horizon + 1))]  # purge
        yield train.tolist(), val.tolist()
        val_start = val_end
