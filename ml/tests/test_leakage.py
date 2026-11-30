"""데이터 누수 테스트.

1) 잘라내기: 전체 데이터로 만든 t일 피처 == t일까지만 남긴 데이터로 만든 t일 피처 (미래 정보 사용 시 실패)
2) 라벨은 반대로 미래를 써야 한다: 잘라내면 t일 라벨이 사라져야(NaN) 정상
3) 카나리아: 미래 수익률을 섞은 가짜 피처는 라벨과 강하게 상관 → 탐지 장치가 동작하는지 확인
합성 데이터로 돌려 실제 데이터 없이도 항상 실행 가능.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from features import anomaly_features, flow_features, labels, price_features  # noqa: E402


def synthetic(n_codes=6, n_days=140, seed=0):
    rng = np.random.default_rng(seed)
    dates = pd.bdate_range("2024-01-01", periods=n_days)
    rows, flows = [], []
    for i in range(n_codes):
        code = f"{i:06d}"
        close = 10000.0
        for d in dates:
            r = rng.normal(0, 0.02)
            o = close * (1 + rng.normal(0, 0.01))
            close = close * (1 + r)
            hi, lo = max(o, close) * 1.01, min(o, close) * 0.99
            sus = rng.random() < 0.02
            rows.append(dict(date=d, code=code, market="KOSPI", open=o, high=hi, low=lo, close=close, volume=0 if sus else 1000,
                             value=close * rng.integers(1000, 5000), mktcap=close * 1e6, ret=r, suspended=sus,
                             adj_open=o, adj_high=hi, adj_low=lo, adj_close=close))
            flows.append(dict(date=d, code=code, market="KOSPI", ind_val=rng.normal(0, 1e8), frg_val=rng.normal(0, 1e8), inst_val=rng.normal(0, 1e8)))
    return pd.DataFrame(rows), pd.DataFrame(flows)


P, F = synthetic()
CUTS = sorted(P["date"].unique())[60::17]


def _at(df, t):
    return df[df["date"] == t].sort_values("code").reset_index(drop=True)


@pytest.mark.parametrize("t", CUTS)
def test_price_features_point_in_time(t):
    full = _at(price_features(P), t)
    cut = _at(price_features(P[P["date"] <= t]), t)
    pd.testing.assert_frame_equal(full, cut, check_exact=False, rtol=1e-12)


@pytest.mark.parametrize("t", CUTS)
def test_flow_features_point_in_time(t):
    full = _at(flow_features(F, P), t)
    cut = _at(flow_features(F[F["date"] <= t], P[P["date"] <= t]), t)
    pd.testing.assert_frame_equal(full, cut, check_exact=False, rtol=1e-12)


def test_labels_use_only_future():
    t = CUTS[0]
    cut = _at(labels(P[P["date"] <= t]), t)
    assert cut[["fwd_1", "fwd_5", "xs_5"]].isna().all().all(), "t일까지만 있으면 라벨은 비어야 한다"
    full = _at(labels(P), t)
    assert full["fwd_5"].notna().any()


def test_canary_detects_future_leak():
    feat = price_features(P).merge(labels(P), on=["date", "code"])
    leak = feat["fwd_5"] + np.random.default_rng(1).normal(0, 0.005, len(feat))  # 미래 정보를 섞은 가짜 피처
    honest = feat["ret_5"]
    ok = feat["fwd_5"].notna() & honest.notna()
    assert abs(np.corrcoef(leak[ok], feat["fwd_5"][ok])[0, 1]) > 0.9
    assert abs(np.corrcoef(honest[ok], feat["fwd_5"][ok])[0, 1]) < 0.3


def test_truncation_test_catches_a_leaky_feature():
    """테스트 자체 검증: 내일 종가를 쓰는(누수) 피처는 잘라내기 비교에서 반드시 달라져야 한다"""
    def leaky(p):
        p = p.sort_values(["code", "date"])
        out = p[["date", "code"]].copy()
        out["tomorrow"] = p.groupby("code")["adj_close"].shift(-1) / p["adj_close"] - 1
        return out
    t = CUTS[0]
    with pytest.raises(AssertionError):
        pd.testing.assert_frame_equal(_at(leaky(P), t), _at(leaky(P[P["date"] <= t]), t))


@pytest.mark.parametrize("t", CUTS)
def test_anomaly_features_point_in_time(t):
    full = _at(anomaly_features(P, F), t)
    cut = _at(anomaly_features(P[P["date"] <= t], F[F["date"] <= t]), t)
    pd.testing.assert_frame_equal(full, cut, check_exact=False, rtol=1e-12)


def test_walk_forward_purges_label_overlap():
    from cv import walk_forward
    dates = pd.bdate_range("2023-01-02", "2025-12-31")
    folds = list(walk_forward(dates, horizon=5))
    assert len(folds) >= 4
    for train, val in folds:
        pos = {d: i for i, d in enumerate(dates)}
        assert max(train) < min(val)
        # 학습 마지막 날 라벨이 끝나는 날(t+5) < 검증 첫날
        assert pos[max(train)] + 5 < pos[min(val)]


def test_feature_columns_exclude_labels():
    """라벨 열이 입력 지표에 섞이면 실패 (실제로 한 번 발생한 실수 — 회귀 방지)"""
    from dataset import feature_columns
    df = price_features(P).merge(labels(P), on=["date", "code"])
    df["y"] = (df["xs_5"] > 0).astype(int)
    cols = feature_columns(df)
    assert not any(c == "y" or c.startswith(("fwd_", "xs_")) for c in cols)
