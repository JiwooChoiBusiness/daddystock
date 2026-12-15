"""교차 채점은 해당 날짜에 공개할 수 있던 순위로 고정한다."""
from pathlib import Path
import sys

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from exp13_cross import paired_interval, replay, supported_check


def sample():
    n = 100
    v = np.arange(n, 0, -1)
    return pd.DataFrame(dict(code=[f"{i:06d}" for i in range(n)], fold=1, date=pd.Timestamp("2026-01-02"),
                             fwd_end_5=pd.Timestamp("2026-01-09"), fwd_5=v / n, ml1=v, base=v, ml3=v,
                             ml4=v, risk=-v))


def test_replay_fixes_the_universe_before_grading():
    data = sample()
    data.loc[0, "fwd_5"] = np.nan
    data["xs_5"] = data.fwd_5 - data.fwd_5.mean()
    result = replay(data.sample(frac=1, random_state=7))
    s = result["summary"]["supported"]
    assert (s["selected"], s["n"], s["upper"], s["vsMl3"]) == (10, 9, 1.0, 0.0)
    supported_check(data, result)
    assert result["summary"]["0-upper"]["n"] == 9
    data["risk"] = data.ml4
    dual = replay(data)["summary"]
    assert "supported" not in dual and dual["both"]["selected"] == 10
    assert dual["flagged"]["n"] == 9


def test_invalid_replay_and_missing_days():
    data = sample()
    with pytest.raises(ValueError):
        replay(data.assign(base=np.nan))
    with pytest.raises(ValueError):
        replay(pd.concat([data, data]))
    assert paired_interval([np.nan] * 60) is None
    np.testing.assert_allclose(paired_interval([0.125, np.nan] * 30), [0.125, 0.125])
