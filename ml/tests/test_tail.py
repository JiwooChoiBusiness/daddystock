"""ML3·4 학습 등급, 확정일, 명단 고정 회귀 검사."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from exp12_tail import daily_metrics
from tail_models import targets, train


def cohort(n=100):
    d = pd.DataFrame({"code": [f"{i:06d}" for i in range(n)], "fwd_5": np.arange(n, 0, -1) / n})
    return d.assign(date=pd.Timestamp("2026-01-02"), fwd_end_5=pd.Timestamp("2026-01-09"))


def test_order_dates_ties_and_unequal_groups():
    a = cohort()
    b = cohort(39).assign(date=pd.Timestamp("2026-01-05"), fwd_5=0.0)
    sizes, relevance, classes = targets(pd.concat([a, b], ignore_index=True))
    assert list(sizes) == [100, 39]
    assert list(np.bincount(relevance[:100])) == [10, 20, 40, 20, 5, 5]
    assert list(np.bincount(classes[:100])) == [10, 80, 10]
    assert list(classes[100:]) == [2] * 3 + [1] * 33 + [0] * 3
    assert list(relevance[100:103]) == [5, 4, 4]


def test_reject_unordered_duplicate_or_unresolved():
    a = cohort()
    for bad in (a.iloc[::-1], pd.concat([a, a]), a.assign(fwd_5=np.nan)):
        with pytest.raises(ValueError):
            targets(bad)
    es = a.assign(date=pd.Timestamp("2026-01-09"), fwd_end_5=pd.Timestamp("2026-01-16"))
    with pytest.raises(ValueError, match="미확정"):
        train(a, es, [], pd.Timestamp("2026-01-19"))
    with pytest.raises(ValueError, match="미확정"):
        train(a.assign(fwd_end_5=pd.Timestamp("2026-01-08")), es, [], pd.Timestamp("2026-01-16"))


def test_no_replacement_for_missing_outcomes_and_independent_risk():
    a = cohort()
    v = a.fwd_5.copy()
    a.loc[0, "fwd_5"] = np.nan
    s = a.assign(xs_5=a.fwd_5 - a.fwd_5.mean(), ml1=v, base=v, breadth=v, ml3=-v, ml4=v, risk=v, fold=1)
    d = daily_metrics(s).iloc[0]
    assert d.ml4_miss == 1 and d.ml4_upper == 1
    assert d.ml3_lower == pytest.approx(9 / 10)
    assert d.ml4_overlap == 1 and d.ml3_overlap == 0
    with pytest.raises(ValueError):
        daily_metrics(s.assign(ml3=np.nan))
