"""예측일의 후보 고정과 정답 확정일 기준 분할 회귀 테스트."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cv import calibration_window, split_evaluation
from dataset import check_market_days, feature_columns
from evaluate import decile_means
from features import labels


def prices():
    dates = pd.bdate_range("2025-01-02", periods=100)
    p = pd.MultiIndex.from_product([["a", "b"], dates], names=["code", "date"]).to_frame(index=False)
    return p.assign(adj_open=100.0, adj_close=101.0, suspended=False)


@pytest.mark.parametrize("h", [5, 20])
def test_horizon_cannot_jump_missing_rows(h):
    p = prices()
    full = labels(p)
    broken = labels(p.drop(index=3))
    assert broken.loc[0, f"fwd_end_{h}"] == full.loc[0, f"fwd_end_{h}"]
    assert np.isnan(broken.loc[0, f"fwd_{h}"])
    assert full.loc[0, f"fwd_{h}"] == pytest.approx(0.01)


@pytest.mark.parametrize("day", [1, 5])
def test_untradable_entry_or_exit(day):
    p = prices()
    p.loc[day, "suspended"] = True
    assert np.isnan(labels(p).loc[0, "fwd_5"])


def test_train_and_calibration_use_matured_outcomes_only():
    d = labels(prices())
    start = d.loc[70, "date"]
    d.loc[71, "xs_5"] = np.nan
    fit, es, test = split_evaluation(d, start)
    assert fit.fwd_end_5.max() < es.date.min()
    assert es.fwd_end_5.max() < start
    assert test.date.min() == start
    assert 71 in test.index  # 예측 당시 자격이 있으나 결과가 누락된 종목도 예측 목록에 유지
    d["fold"] = np.select([d.date < d.loc[35, "date"], d.date < start], [0, 1], default=2)
    prev = calibration_window(d, 2)
    assert prev.fwd_end_5.max() < start and prev.date.max() == d.loc[64, "date"]
    assert len(d[d.fold < 2]) - len(prev) == 10
    assert not feature_columns(d.assign(up=1, z=2, med=3, y=1))


def test_deciles_do_not_replace_a_missing_winner():
    df = pd.DataFrame({"date": ["D"] * 110, "score": np.arange(110), "ret": np.zeros(110)})
    df.loc[108:, "ret"] = np.nan
    df.loc[98, "ret"] = 0.2
    assert decile_means(df, "score", "ret").iloc[0] == 0.0
    assert decile_means(df, "score", "ret", bottom=True).iloc[0] == 0.0


def test_empty_market_is_not_a_zero_flow():
    p = prices()
    p["market"] = p["code"].map({"a": "KOSPI", "b": "KOSDAQ"})
    check_market_days(p, p.assign(ind_val=0))
    with pytest.raises(ValueError, match="KOSDAQ"):
        check_market_days(p, p.drop(index=100))
