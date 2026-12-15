"""ML4 필터는 신호일의 순위로만 결정하고, 빈자리는 사전에 정한 방식으로 처리한다."""
from itertools import combinations
from pathlib import Path
import sys

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import COST
from exp15_risk_filter import INPUTS, ci, evaluate, evaluate_days, outcomes, plans, same_size_control, with_volatility


def sample(n=100):
    x = np.arange(n, dtype=float)
    return pd.DataFrame(dict(ml1=-x, base=-x, ml3=-x, risk=x),
                        index=pd.Index([f"{i:06}" for i in range(n)], name="code"))


def test_refill_uses_only_previously_ranked_non_warning_stocks():
    data = sample(109)
    data.loc[["000002", "000003", "000010"], "risk"] = 200
    plan = plans(data)["ml3"]
    assert plan.original.tolist() == list(range(10))
    assert plan.removed.tolist() == [2, 3]
    assert plan.added.tolist() == [11, 12]
    assert set(plan.kept) == set(range(10)) - {2, 3}
    # 원 명단과 차순위 명단 모두 일부 결과가 없다. 뒤에 있는 수익률이 큰 종목으로 대체하면 안 된다.
    ret = pd.Series(0.02, index=data.index)
    ret.iloc[[4, 11]] = np.nan
    ret.iloc[13] = 3
    s = evaluate(plan, outcomes(ret))
    assert (s["observed"], s["scored_removed"], s["scored_added"], s["scored_fill"]) == (9, 2, 1, 8)
    assert s["refill"] == pytest.approx(0.02 - COST)
    assert s["cash"] == pytest.approx(0.8 * (0.02 - COST))
    assert not s["complete"] and np.isnan(s["selection"])


def test_ties_follow_code_order_and_all_blocked_is_cash_only():
    data = sample().assign(ml1=0, base=0, risk=0)
    plan = plans(data)["ens"]
    assert plan.removed.tolist() == list(range(10))
    assert plan.added.tolist() == list(range(10, 20))
    ret = pd.Series(0.01, index=data.index)
    ret.iloc[:10] = -0.2
    s = evaluate(plan, outcomes(ret))
    assert s["cash"] == 0
    assert s["lower"] == 1 and s["refill_lower"] == 0
    assert s["delta"] == pytest.approx(0.21)
    assert s["refill"] == pytest.approx(0.01 - COST)
    assert s["selection"] == pytest.approx(0.0)
    assert np.isnan(s["kept_lower"])


def test_no_overlap_stays_in_average_and_invariant_to_order():
    day = sample().reset_index().assign(fwd_5=np.linspace(-0.03, 0.05, 100))
    first = day.assign(date=pd.Timestamp("2026-01-02"))
    second = day.assign(date=pd.Timestamp("2026-01-05"), risk=-day.risk)
    both = pd.concat([first, second], ignore_index=True)
    d = evaluate_days(both)["ml1"]
    pd.testing.assert_frame_equal(evaluate_days(both.sample(frac=1, random_state=1))["ml1"], d)
    assert d.removed.tolist() == [0, 10]
    assert d.cash_delta.iloc[0] == d.delta.iloc[0] == 0
    assert d.delta.mean() == pytest.approx(d.delta.iloc[1] / 2)
    assert ci(d, "delta") == "변경일 부족"
    changed = evaluate_days(both.assign(fwd_5=-both.fwd_5))["ml1"]
    pd.testing.assert_series_equal(d.removed, changed.removed)


def test_conditional_random_control_matches_all_possible_deletions():
    data = sample()
    data.loc[["000000", "000001"], "risk"] = 200
    plan = plans(data)["ml3"]
    ret = pd.Series(np.arange(100, dtype=float) / 100)
    ret.iloc[0] = 1.5
    facts = outcomes(ret)
    s = evaluate(plan, facts)
    draws = [facts[list(kept) + plan.added.tolist()].mean(axis=0)
             for kept in combinations(plan.original, len(plan.kept))]
    expected = np.mean(draws, axis=0)
    assert s["selection"] == pytest.approx(s["refill"] - expected[0])
    assert s["selection_lower"] == pytest.approx(s["refill_lower"] - expected[1])
    other = same_size_control(plan, np.arange(100, dtype=float))
    assert other.removed.tolist() == [9, 8]
    assert other.added.tolist() == plan.added.tolist()


def test_volatility_uses_only_history_available_on_signal_date():
    dates = pd.bdate_range("2026-01-02", periods=25)
    p = pd.MultiIndex.from_product([dates, sample().index], names=["date", "code"]).to_frame(index=False)
    p["ret"] = np.random.default_rng(11).normal(0, 0.02, len(p))
    scores = sample().reset_index().assign(date=dates[19])
    p = p[~((p.code == "000000") & (p.date == dates[0]))]
    full = with_volatility(scores, p)
    assert pd.isna(full.vol20.iloc[0]) and len(full) == 100
    pd.testing.assert_frame_equal(full, with_volatility(scores, p[p.date <= dates[19]]))
    with pytest.raises(ValueError, match="이력 부족"):
        with_volatility(scores, p[p.date < dates[19]])


def test_matching_cash_exposure_cancels_added_stocks_on_complete_days():
    data = sample()
    data.loc[["000004", "000005"], "risk"] = 200
    df = data.reset_index().assign(date=pd.Timestamp("2026-01-02"), vol20=np.arange(100),
                                   fwd_5=np.linspace(-0.2, 0.4, 100))
    d = evaluate_days(df)["ml3"].iloc[0]
    assert d.selection == pytest.approx(d.cash - d.before * 0.8)
    expected = (df.fwd_5.iloc[8:10].sum() - df.fwd_5.iloc[4:6].sum()) / 10
    assert d.matched_delta == pytest.approx(expected)
    df.loc[10, "fwd_5"] = np.nan
    missing = evaluate_days(df)["ml3"].iloc[0]
    assert not missing.complete and np.isnan(missing.matched_delta)


def test_bad_signals_and_unscorable_outcomes_are_not_substituted():
    data = sample()
    for key in INPUTS:
        with pytest.raises(ValueError):
            plans(data.assign(**{key: np.nan}))
    with pytest.raises(ValueError):
        plans(pd.concat([data, data]))
    with pytest.raises(ValueError):
        outcomes(pd.Series([np.nan] * 100))
    ret = pd.Series([np.nan] * 10 + [0.01] * 90)
    with pytest.raises(ValueError, match="채점 결과"):
        evaluate(plans(data)["ml1"], outcomes(ret))
