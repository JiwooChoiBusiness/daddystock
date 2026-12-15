"""이전에 열어 본 7차 시험 구간에서 공통 ML2 학습 경로를 재현한다.

기존 보고서와 운영 모델은 보존한다. 새 입력 실험은 exp11_ml2.py에서 연구 구간만 사용한다.
"""
from __future__ import annotations

import os

from ml2_training import EPOCHS, SEED, log, predict, train

import lightgbm as lgb
import pandas as pd

from common import DATA, lockbox_start
from cv import split_evaluation
from dataset import feature_columns
from exp06_lockbox import MIN_VALUE, PARAMS, build_all
from ml2_inputs import Batches, build_panel, prepare
from ml2_report import write_report
from train_ml2_final import save_candidate


def run_fold(fit, es, test, panel, cols, folder, fold, *, screen, variants, epochs):
    """ML1과 모든 ML2 후보가 같은 학습·검증·예측 행을 사용한다."""
    if (fit.empty or es.empty or test.empty or es["fwd_end_5"].max() >= test["date"].min()
            or fit["fwd_end_5"].max() >= es["date"].min()):
        raise ValueError("ML2 평가 날짜 또는 정답 확정일 확인 필요")
    if screen:
        fit = fit.sample(n=min(20000, len(fit)), random_state=SEED)
        es = es.sample(n=min(5000, len(es)), random_state=SEED)
    log(f"구간 {fold} · 학습 {len(fit):,} · 조기 종료 {len(es):,} · 평가 {len(test):,} · {test.date.min():%Y-%m-%d}~{test.date.max():%Y-%m-%d}")
    m1 = lgb.LGBMClassifier(**{**PARAMS, "n_jobs": 4})
    m1.fit(fit[cols], fit["y"], eval_set=[(es[cols], es["y"])], callbacks=[lgb.early_stopping(100, verbose=False)])
    out = test[["date", "code", "y", "xs_5", "fwd_5", "fwd_end_5"]].copy()
    out["fold"] = fold
    out["breadth_at_close"] = test["breadth"] + 0.5
    out["ml1"] = m1.predict_proba(test[cols])[:, 1]
    fold_dir = folder / f"fold{fold}"
    fold_dir.mkdir(parents=True, exist_ok=True)
    out.to_parquet(fold_dir / "ml1.parquet", index=False)
    for variant in variants:
        model, scale, auc, epoch = train(panel, fit, es, variant, epochs)
        out[variant] = predict(model, Batches(panel, test, scale, variant))
        save_candidate(fold_dir / variant, model, scale, variant, es, auc, epoch, panel, test)
        out[["date", "code", variant]].to_parquet(fold_dir / variant / "scores.parquet", index=False)
    return out


def main():
    data = build_all()
    data = data[data["value"] >= MIN_VALUE].copy()
    cols = feature_columns(data)
    parts = build_panel(pd.read_parquet(DATA / "prices.parquet"), pd.read_parquet(DATA / "flows.parquet"))
    d = prepare(data, *parts)
    fit, es, test = split_evaluation(d, lockbox_start(d["date"].max()))
    screen = bool(os.environ.get("ML2_SMOKE"))
    if screen:
        test = test[test["date"].isin(sorted(test["date"].unique())[:30])]
    folder = DATA / ("ml2_replay_screen" if screen else "ml2_replay")
    scores = run_fold(fit, es, test.sort_values(["date", "code"]), parts[0], cols, folder, 1,
                      screen=screen, variants=["base"], epochs=EPOCHS)
    log(str(write_report(scores, screen, SEED, EPOCHS, replay=True)))


if __name__ == "__main__":
    main()
