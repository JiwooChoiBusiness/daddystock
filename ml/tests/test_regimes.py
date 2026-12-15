from pathlib import Path
import sys

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from exp14_regimes import START, check_calendar, grade, offsets, replay, selections
from market_regime import classify, market_returns


def test_market_uses_yesterday_and_calendar_not_last_observation():
    dates = pd.bdate_range("2026-01-02", periods=3)
    rows = [dict(date=d, code=c, market="KOSPI" if c != "B" else "KOSDAQ", name=c, value=1e8,
                 suspended=False, ret=0.0) for d in dates for c in "ABCDE"]
    data = pd.DataFrame(rows)
    data.loc[[5, 11], "value"] = 1     # A는 전날 기준 탈락, B는 오늘 거래대금과 무관
    data.loc[10:14, "ret"] = [-0.1, 0.8, 0.1, -0.1, -0.3]
    data.loc[13, "suspended"] = True
    data = data.drop(9)  # E는 어제 시세가 없다
    actual = market_returns(data.sample(frac=1, random_state=7))
    assert actual.iloc[-1] == pytest.approx((0.3 + 0.1) / 2)
    with pytest.raises(ValueError, match="누락"):
        market_returns(data.drop(11))
    with pytest.raises(ValueError, match="중복"):
        market_returns(pd.concat([data, data]))


def test_market_threshold_only_uses_the_previous_hundred_values():
    r = pd.Series(np.random.default_rng(5).normal(0, 0.012, 170))
    full = classify(r)
    assert full.index.min() == 119
    pd.testing.assert_frame_equal(full.loc[:134], classify(r.iloc[:135]))
    r.iloc[134] = 0.2
    assert classify(r).loc[134, "cutoff"] == pytest.approx(full.loc[134, "cutoff"])
    assert classify(r).loc[134, "highVol"]
    r.iloc[70] = np.nan
    assert classify(r).empty
    for v, trend in [(0.03, "flat"), (-0.03, "flat"), (-0.031, "down"), (0.031, "up")]:
        assert classify(pd.Series([0.0] * 119 + [v])).trend.iloc[-1] == trend


def test_grade_before_excluding_missing_and_no_duplicate_vote():
    rank = np.arange(100, 0, -1)
    data = pd.DataFrame(dict(date=START, fold=2, fwd_end_5=START + pd.Timedelta(days=7),
                             code=[f"{i:06}" for i in range(100)], fwd_5=rank / 100,
                             ml1=rank, base=rank, ml3=rank, ml4=rank, risk=-rank))
    data.loc[0, "fwd_5"] = np.nan
    data.loc[1, "risk"] = 1
    data["xs_5"] = data.fwd_5 - data.fwd_5.mean()
    daily, picks = grade(data, replay(data))
    assert (daily["ml3"].selected.iloc[0], daily["ml3"].n.iloc[0]) == (10, 9)
    assert daily["ml3"].absolute.iloc[0] - daily["ml3"].net.iloc[0] == pytest.approx(data.fwd_5.mean())
    assert daily["ml3"].absolute.iloc[0] == pytest.approx(data.fwd_5.iloc[1:10].mean() - 0.0025)
    assert len(picks) == 8
    assert daily["flagged"].n.iloc[0] == 1
    assert daily["ml4"].warning.iloc[0] == pytest.approx(0.9)
    top, _ = selections(data.assign(ml3=1))
    assert top["ml3"].tolist() == [True] * 10 + [False] * 90
    assert offsets(pd.Series([np.nan] + list(range(1, 10)))) == [5, 3.5, 4.5, 5.5, 6.5]


def test_guard_against_future_labels_wrong_sessions_and_gaps():
    days = pd.bdate_range(START, periods=9)
    frame = pd.DataFrame(dict(date=days[:-5], code="A", fold=2, cutoff=START,
                              labelsThrough=START - pd.Timedelta(days=1), fwd_end_5=days[5:],
                              xs_5=0.0, fwd_5=0.0, ml1=1, base=1, ml3=1, ml4=1, risk=0, middle=0))
    check_calendar(frame, days)
    for bad in [frame.assign(labelsThrough=START), frame.assign(fwd_end_5=days[4:-1]), frame.drop(0),
                frame.assign(fold=1), frame.assign(ml1=np.inf)]:
        with pytest.raises(ValueError):
            check_calendar(bad, days)
