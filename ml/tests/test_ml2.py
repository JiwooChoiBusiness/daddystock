"""ML2 입력·시점·비교 방식 회귀 검사. TensorFlow가 없는 분석 환경에서도 실행한다."""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import COST
from ml2_inputs import Batches, TAB_COLS, build_panel, fit_scale, prepare, tabular, with_krx_rank
from ml2_report import add_blends, block_ci, close_regimes, daily_scores, load_full_scores


def panel_data():
    dates = pd.bdate_range("2025-01-01", periods=72)
    rows = pd.MultiIndex.from_product([["A", "B", "C"], dates], names=["code", "date"]).to_frame(index=False)
    p = rows.assign(market=np.where(rows.code == "C", "KOSDAQ", "KOSPI"),
                    ret=np.where(rows.code == "A", 0.01, 0.0), suspended=False,
                    adj_open=100.0, adj_high=102.0, adj_low=99.0, adj_close=101.0, value=1e9)
    p.loc[(p.code == "B") & (p.date == dates[60]), "suspended"] = True
    flows = rows.assign(ind_val=0.0, frg_val=np.where(rows.date >= dates[55], 2.5e8, 0.0),
                        inst_val=np.where(rows.date < dates[55], 5e8, 0.0))
    d = rows.assign(fwd_5=0.1, **{k: np.nan for k in TAB_COLS})
    return dates, p, flows, d


def test_inputs_identical_after_truncation_and_future_listing():
    dates, p, f, d = panel_data()
    cut = dates[63]
    # 뒤늦게 상장된 종목이 정렬 순서와 패널 크기까지 바꾼다.
    future = p[(p.code == "A") & (p.date > cut)].assign(code="0", ret=0.29)
    whole = build_panel(pd.concat([p, future]), f)
    short = build_panel(p[p.date <= cut], f[f.date <= cut])
    a = prepare(d, *whole)
    b = prepare(d[d.date <= cut], *short)
    fit = a[a.date <= cut]
    scale = fit_scale(whole[0], fit)
    np.testing.assert_array_equal(scale, fit_scale(short[0], b))
    for variant in ("base", "breadth", "flow"):
        x = Batches(whole[0], fit, scale, variant).get(0)
        y = Batches(short[0], b, scale, variant).get(0)
        for left, right in zip(x, y):
            np.testing.assert_array_equal(left, right)


def test_context_is_mutually_exclusive_and_uses_trading_days():
    dates, p, f, data = panel_data()
    parts = build_panel(p, f)
    d = prepare(data, *parts)
    a = d[d.code == "A"]
    assert a.date.min() == dates[59]
    np.testing.assert_array_equal(tabular(a, "base")[0], [0.5] * len(TAB_COLS) + [0, 0, 0])
    np.testing.assert_allclose(tabular(a, "flow")[0, -3:], [0, 0.25, -0.5])
    np.testing.assert_allclose(tabular(a, "breadth")[:2, -3:], [[0, 0, 0], [0.5, 0, 0]])
    assert d[d.code == "C"].breadth.iloc[0] == -0.5
    with pytest.raises(ValueError, match="60거래일"):
        Batches(parts[0], a.assign(di=58), fit_scale(parts[0], a))


def test_fit_scale_ignores_everything_outside_fit():
    panel = np.array([[[1, 0], [3, 0], [100, 1]], [[100, 1]] * 3], dtype=np.float32)
    fit = pd.DataFrame({"ci": [0, 0], "di": [0, 1]})
    np.testing.assert_array_equal(fit_scale(panel, fit), [1.0, 1.0])


def test_official_rank_keeps_exact_ties_and_the_original_universe():
    dates, p, _, d = panel_data()
    p = p.assign(name=p.code, ret=np.where(p.code == "C", -0.01, 0.01))
    p.loc[p.code == "C", "value"] = 2e8  # 순위 분모에는 포함되지만 최종 예측 대상에서는 제외
    target = d[d.code != "C"].copy()
    target["ret_1_rk"] = np.where(target.code == "B", 1.0, 2/3)
    result = with_krx_rank(target, p)
    assert result.loc[result.date == dates[0], "krx_ret_1_rk"].isna().all()
    last = result[result.date == dates[-1]]
    np.testing.assert_allclose(tabular(last, "base")[:, 0], [2.5/3, 2.5/3])
    np.testing.assert_array_equal(last["ret_1_rk"], [2/3, 1.0])


def test_graded_cohorts_preserve_ties_and_missing_outcomes():
    ret = np.zeros(100)
    ret[0], ret[10], ret[89], ret[99] = np.nan, 1, -1, -0.1
    rows = pd.DataFrame({"date": "2026-03-04", "code": [f"{i:03}" for i in range(100)],
                         "ml1": 0.5, "base": 0.5, "fold": 1, "xs_5": ret, "fwd_5": ret,
                         "y": np.where(np.isnan(ret), np.nan, ret > 0)})
    daily, keys = daily_scores(rows.iloc[::-1])
    assert keys == ["ml1", "base", "ens"]
    assert daily["ens_net"].iat[0] == pytest.approx(-COST)
    assert daily["base_bottom"].iat[0] == pytest.approx(-0.01)
    assert "ens_brier" not in daily
    with pytest.raises(ValueError, match="누락"):
        daily_scores(rows.assign(base=np.nan))


def test_paired_interval_is_reproducible():
    x = pd.Series(np.arange(30, dtype=float) / 100)
    np.testing.assert_allclose(block_ci(x - x + 0.01), [0.01, 0.01])
    np.testing.assert_array_equal(block_ci(x), block_ci(x))
    with pytest.raises(ValueError, match="표본 부족"):
        block_ci(x.iloc[:5])


def test_ensemble_uses_today_ranks_even_for_missing_outcomes():
    rows = pd.DataFrame({"date": [1, 1, 1, 2], "ml1": [1, 2, 2, 0], "base": [3, 2, 1, 0],
                         "breadth": [2, 3, 1, 1], "xs_5": [np.nan, 1.0, -1.0, 0.0]})
    scored = add_blends(rows, extended=True)
    assert scored["weighted"].iat[0] == pytest.approx((2 / 3 + 1) / 3)
    assert scored["breadth_ens"].iat[1] == pytest.approx((2.5 / 3 + 1) / 2)
    assert scored["ens"].iat[3] == 1
    changed = add_blends(rows.assign(xs_5=999), extended=True)
    for key in ("ens", "weighted", "breadth_ens"):
        np.testing.assert_array_equal(changed[key], scored[key])


def test_close_regimes_use_the_signal_day_only():
    rows = pd.DataFrame({"date": [1, 1, 2, 3, 4], "breadth_at_close": [0.10, 0.50, 0.4, 0.6, 0.65]})
    assert close_regimes(rows).tolist() == ["약세", "중립", "중립", "강세"]
    with pytest.raises(ValueError, match="상승 비율"):
        close_regimes(rows.assign(breadth_at_close=np.nan))


def test_full_comparison_report_keeps_unscored_and_omits_rank_probability(tmp_path, monkeypatch):
    import ml2_report
    monkeypatch.setattr(ml2_report, "ROOT", tmp_path)
    (tmp_path / "reports").mkdir()
    rows = pd.MultiIndex.from_product([pd.bdate_range("2025-01-01", periods=12), range(100)],
                                     names=["date", "code"]).to_frame(index=False)
    p = rows["code"] / 100
    data = rows.assign(ml1=p, base=p, flow=p, breadth=1-p, breadth_at_close=0.6,
                       fold=1, fwd_5=p - 0.5, xs_5=p - 0.495, y=(p > 0.495).astype(float))
    data.loc[0, ["xs_5", "y", "fwd_5"]] = np.nan
    daily, keys = daily_scores(data, extended=True)
    assert len(keys) == 7 and not any(k in daily for k in ("ens_brier", "weighted_brier", "breadth_ens_brier"))
    assert daily["ml1_upper"].iat[0] == pytest.approx(0.9)
    assert daily["ml1_upper"].iat[1] == pytest.approx(1.0)
    assert daily["breadth_lower"].iat[0] == pytest.approx(1.0)
    assert daily["ml1_lower"].max() == 0
    path = ml2_report.write_report(data, False, 7, 8)
    report = path.read_text(encoding="utf-8")
    assert "정답 미확인 1건" in report and "중립 12일" in report
    assert "nan" not in report.lower()


def test_rescoring_checks_input_versions_and_labels(tmp_path):
    for fold, start in enumerate(("2025-01-01", "2025-03-01"), 1):
        part = tmp_path / f"fold{fold}"
        part.mkdir()
        frame = pd.DataFrame({"date": pd.bdate_range(start, periods=30), "code": "A", "ml1": 0.5, "fold": fold})
        frame["fwd_end_5"] = frame["date"] + pd.offsets.BDay(5)
        frame.to_parquet(part / "ml1.parquet", index=False)
        for key in ("base", "breadth", "flow"):
            dest = part / key
            dest.mkdir()
            frame[key] = 0.5
            frame[["date", "code", key]].to_parquet(dest / "scores.parquet", index=False)
            model = {"context": key, "version": key, "labelsThrough": "2024-12-31", "seed": 7}
            parity = {"version": key, "date": frame["date"].max().strftime("%Y%m%d")}
            (dest / "ml2.json").write_text(json.dumps(model), encoding="utf-8")
            (dest / "parity_ml2.json").write_text(json.dumps(parity), encoding="utf-8")
        frame.to_parquet(tmp_path / f"fold{fold}.parquet", index=False)
    data, runs = load_full_scores(tmp_path)
    assert len(data) == 60 and len(runs) == 6
    path = tmp_path / "fold2" / "flow" / "ml2.json"
    for change in ({"labelsThrough": "2025-03-03"}, {"version": "stale"}):
        path.write_text(json.dumps({**model, **change}), encoding="utf-8")
        with pytest.raises(ValueError, match="버전 또는 날짜"):
            load_full_scores(tmp_path)
