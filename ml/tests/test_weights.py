"""가중치 산정 시점과 명단 선정은 정답 관측 시점과 분리한다."""
from pathlib import Path
import sys

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import COST
from exp16_weights import INPUTS, Result, choose, points, simulate, weights

DATES = pd.bdate_range("2026-01-05", periods=80)


def sample(n=24):
    frames = []
    for i in range(n):
        x = np.arange(100)
        frames.append(pd.DataFrame(dict(
            code=[f"{j:06}" for j in x], date=DATES[i], fold=1, labelsThrough=DATES[0] - pd.Timedelta(days=1),
            fwd_end_5=DATES[i + 5], fwd_5=(x - 50) / 100, ml1=x, base=-x, ml3=x % 7, risk=x)))
    market = pd.DataFrame({"trend": ["up" if i % 2 else "down" for i in range(n)],
                           "highVol": [i % 3 == 1 for i in range(n)]}, index=DATES[:n])
    return pd.concat(frames, ignore_index=True), market


def test_pairwise_points_split_ties_and_ignore_winning_margin():
    p = points(np.array([[5, 2, 1], [5, 5, 1], [1, 1, 1], [90, 2, 1]]))
    np.testing.assert_allclose(p, [[2/3, 1/3, 0], [0.5, 0.5, 0], [1/3] * 3, [2/3, 1/3, 0]])
    np.testing.assert_allclose(points(np.array([[1, 2], [1, 1]])), [[0, 1], [0.5, 0.5]])
    with pytest.raises(ValueError):
        points(np.array([[1, np.nan]]))


def test_last_matured_sessions_only_and_model_reset():
    history = [Result(DATES[i], DATES[i + 5], 1, "up", True, (i, 4.5, 5.5)) for i in range(10)]
    w, meta = weights(history, DATES[12], 1, "flat", False, window=2, prior=2)
    # 12일째 확정되는 7번 신호는 제외하고 5·6번 신호만 사용한다.
    assert (meta["history"], meta["lastEnd"], meta["sameTrend"], meta["sameVol"]) == (2, DATES[11], 0, 0)
    np.testing.assert_allclose(w["market2"], [0.75, 0.25])
    np.testing.assert_allclose(w["market3"], w["recent3"])
    other, meta = weights(history, DATES[12], 2, "up", True)
    assert meta["history"] == 0 and pd.isna(meta["lastEnd"])
    np.testing.assert_allclose(other["market2"], [0.5, 0.5])
    np.testing.assert_allclose(other["market3"], [1/3] * 3)


def test_market_changes_only_conditional_weights_with_partial_pooling():
    history = [Result(DATES[i], DATES[i + 5], 1, "up" if i < 10 else "down", False,
                      (1, 0, 0) if i < 10 else (0, 1, 0)) for i in range(20)]
    up, _ = weights(history, DATES[30], 1, "up", True)
    down, _ = weights(history, DATES[30], 1, "down", True)
    np.testing.assert_allclose(up["recent2"], [0.5, 0.5])
    np.testing.assert_allclose(up["trend2"], [7/12, 5/12])
    np.testing.assert_allclose(up["market2"], [13/24, 11/24])
    np.testing.assert_allclose(up["market2"], down["market2"][::-1])
    for w in [*up.values(), *down.values()]:
        assert np.all(w >= 0) and w.sum() == pytest.approx(1)


def test_future_labels_cannot_change_weights_or_past_results():
    scores, market = sample()
    full, trace = simulate(scores, market, check=True)
    cut = DATES[14]
    changed = scores.copy()
    changed.loc[scores.fwd_end_5 >= cut, "fwd_5"] *= -1
    perturbed, trace2 = simulate(changed.sample(frac=1, random_state=3), market)
    pd.testing.assert_frame_equal(trace.loc[:cut], trace2.loc[:cut])
    assert trace.market2_ml1.iloc[15] != trace2.market2_ml1.iloc[15]
    for key in full:
        pd.testing.assert_frame_equal(full[key].iloc[:9], perturbed[key].iloc[:9])
    _, short = simulate(scores[scores.date <= cut], market.loc[:cut])
    pd.testing.assert_frame_equal(trace.loc[:cut], short)
    assert (trace.lastEnd.dropna() < trace.lastEnd.dropna().index).all()


def test_risk_penalties_and_no_replacement_after_grading():
    data, market = sample(1)
    data.loc[99, "fwd_5"] = np.nan
    # 위험 순위 1~5등은 10점, 6~10등은 5점 감점한다.
    data["ml3"] = data.ml1
    data["base"] = data.ml1
    mix, _ = weights([], DATES[0], 1, "down", False)
    chosen = choose(data.set_index("code")[INPUTS], mix)
    assert chosen["market2"].tolist() == list(range(99, 89, -1))
    assert chosen["hard2"].tolist() == list(range(89, 79, -1))
    assert len(set(chosen["soft2"]) & set(chosen["market2"])) in range(1, 10)
    assert all(len(np.unique(v)) == 10 for v in chosen.values())
    result, _ = simulate(data, market, check=True)
    assert result["market2"].iloc[0].n == 9
    assert result["market2"].iloc[0].net == pytest.approx(data.fwd_5.iloc[90:99].mean() - COST)
    assert result["hard2"].iloc[0].n == 10


def test_invalid_date_market_and_inputs_stop_replay():
    scores, market = sample(1)
    for broken in [scores.assign(labelsThrough=DATES[0]), scores.assign(fwd_end_5=DATES[0]),
                   scores.assign(risk=np.inf), pd.concat([scores, scores])]:
        with pytest.raises(ValueError):
            simulate(broken, market)
    with pytest.raises(ValueError):
        simulate(scores, market.assign(trend="missing"))
    with pytest.raises(ValueError):
        simulate(scores, market.iloc[:0])
