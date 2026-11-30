"""시간순 워크포워드 분할 (무작위 분할 금지).

학습: 처음부터 검증 시작 전까지 (확장형). 검증: 이후 val_months개월.
purge: 학습 마지막 날의 라벨(t+1 시가 → t+h 종가)이 검증 기간과 겹치지 않도록 h+1 거래일을 학습에서 뺀다.
"""
from __future__ import annotations

import pandas as pd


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
