"""실험 공용 데이터셋: 피처 + 라벨 + 연구 대상 필터 + 봉인 구간 분리."""
from __future__ import annotations

import numpy as np
import pandas as pd

from common import DATA, lockbox_start, research_universe
from features import anomaly_features, cross_section_ranks, flow_features, labels, price_features

H = (1, 5, 20)
RANK_COLS = ["ret_1", "ret_5", "ret_20", "ret_60", "ma_gap_5", "ma_gap_20", "ma_gap_60", "rsi14", "vol20", "value_ratio", "log_mktcap"]


def load(with_flows: bool = True) -> tuple[pd.DataFrame, pd.Timestamp]:
    """반환: (연구 기간 데이터, 봉인 구간 시작일). 봉인 구간 행은 아예 돌려주지 않는다."""
    p = pd.read_parquet(DATA / "prices.parquet")
    fpath = DATA / "flows.parquet"
    flows = pd.read_parquet(fpath) if with_flows and fpath.exists() else None
    feat = price_features(p).merge(labels(p, H), on=["date", "code"])
    feat = feat.merge(anomaly_features(p, flows), on=["date", "code"])
    if flows is not None:
        feat = feat.merge(flow_features(flows, p), on=["date", "code"], how="left")
    feat = feat.merge(p[["date", "code", "name", "value"]], on=["date", "code"])
    feat = feat[research_universe(feat)].copy()
    num = feat.select_dtypes(include=[np.number]).columns
    feat[num] = feat[num].replace([np.inf, -np.inf], np.nan)  # 0으로 나눈 값 등 → 결측
    feat = cross_section_ranks(feat, RANK_COLS)  # 같은 날 안 순위 (대상 종목 안에서)
    for h in H:  # 시장 기준선 = 연구 대상 안 같은 날 평균
        feat[f"xs_{h}"] = feat[f"fwd_{h}"] - feat.groupby("date")[f"fwd_{h}"].transform("mean")
    lb = lockbox_start(feat["date"].max())
    research = feat[feat["date"] < lb].reset_index(drop=True)
    return research, lb


def feature_columns(df: pd.DataFrame) -> list[str]:
    # 라벨·라벨 파생 열은 절대 입력에 넣지 않는다 (y, fwd_*, xs_*, fold 등)
    drop = {"date", "code", "market", "name", "value", "suspended", "y", "fold"} | {c for c in df.columns if c.startswith(("fwd_", "xs_", "y_"))}
    return [c for c in df.columns if c not in drop and df[c].dtype != object and np.issubdtype(df[c].dtype, np.number)]
