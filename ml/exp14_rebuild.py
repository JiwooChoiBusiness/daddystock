"""13차의 두 분할을 복원하고, 두 번째 분할을 고정해 이후 기간의 예측을 만든다."""
from __future__ import annotations

import argparse
import hashlib
import json

from ml2_training import log, predict as predict_sequence  # Windows에서는 TensorFlow를 먼저 불러온다.

import lightgbm as lgb
import numpy as np
import pandas as pd

from common import DATA, LOCKBOX_FIXED
from cv import split_evaluation
from dataset import feature_columns
from exp06_lockbox import MIN_VALUE, PARAMS, build_all
from exp11_rank_check import restore
from ml2_inputs import Batches, build_panel, prepare
from ml2_report import load_full_scores
from tail_models import KEYS, predict, prepare as tail_data, train

OUT = DATA / "regime_replay"
END = pd.Timestamp("2026-11-27")
START = pd.Timestamp(LOCKBOX_FIXED)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def check_weights(w, es):
    payload = {k: v for k, v in w.items() if k != "version"}
    key = hashlib.sha256(json.dumps(payload, sort_keys=True, allow_nan=False).encode()).hexdigest()
    if (w["version"] != "ml2-base-" + key[:12] or w["context"] != "base"
            or pd.Timestamp(w["labelsThrough"]) != es.fwd_end_5.max()
            or pd.Timestamp(w["trainedThrough"]) != es.date.max()):
        raise ValueError("ML2 기본형 가중치 또는 학습 구간 불일치")


def replay_fold(d, cols, tail, tcols, panel, old, w, fold):
    cutoff = old.date.min()
    fit, es, test = split_evaluation(d, cutoff)
    # 기존 60개 신호일과 이후 기간 사이의 라벨이 겹치지 않게 한다.
    keep = test.date.isin(old.date.unique())
    if fold == 2:
        keep |= (test.date >= START) & (test.fwd_end_5 <= END)
    test = test[keep].sort_values(KEYS).reset_index(drop=True)
    if fit.fwd_end_5.max() >= es.date.min() or es.fwd_end_5.max() >= cutoff:
        raise ValueError("학습 경계 오류")
    check_weights(w, es)
    log(f"구간 {fold} · 학습 {len(fit):,}건 · 조기 종료 {len(es):,}건 · 예측 {len(test):,}건")
    model = lgb.LGBMClassifier(**{**PARAMS, "n_jobs": 4})
    model.fit(fit[cols], fit.y, eval_set=[(es[cols], es.y)], callbacks=[lgb.early_stopping(100, verbose=False)])
    ml1 = model.predict_proba(test[cols])[:, 1]
    seq = restore(w)
    ml2 = predict_sequence(seq, Batches(panel, test, np.asarray(w["scale"], dtype=np.float32), "base"))
    log(f"구간 {fold} · ML1 {model.best_iteration_}회 · ML2 {w['version']} 복원 완료")
    del fit, es
    fit, es, test_tail = split_evaluation(tail, cutoff)
    test_tail = test_tail[test_tail.date.isin(test.date.unique())].reset_index(drop=True)
    checks = KEYS + ["fwd_5", "fwd_end_5", "xs_5"]
    pd.testing.assert_frame_equal(test[checks], test_tail[checks], check_exact=True)
    models = train(fit, es, tcols, cutoff)
    scores = predict(models, test_tail, tcols)
    scores["ml1"], scores["base"] = ml1, ml2
    scores["fold"] = fold
    scores["cutoff"] = cutoff
    scores["labelsThrough"] = es.fwd_end_5.max()
    earlier = scores[scores.date < START]
    pd.testing.assert_frame_equal(earlier[checks], old[checks].reset_index(drop=True), check_exact=True)
    errors = {k: float(np.max(np.abs(earlier[k].to_numpy() - old[k].to_numpy()))) for k in ("ml1", "base", "ml3", "ml4", "risk")}
    log(f"구간 {fold} · 과거 점수와 최대 오차 {errors}")
    if any(not np.isfinite(v) or v > (5e-5 if k == "base" else 1e-10) for k, v in errors.items()):
        raise ValueError(f"원본과 점수 불일치 {errors}")
    info = dict(fold=int(fold), cutoff=str(cutoff.date()), labelsThrough=w["labelsThrough"],
                rounds=[model.best_iteration_, w["bestEpoch"], *(m.best_iteration_ for m in models)],
                ml2Version=w["version"], error=errors)
    return scores, info


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="독립 실행 결과가 저장된 모든 행과 같은지 확인한다.")
    args = parser.parse_args()
    OUT.mkdir(exist_ok=True)
    original, runs = load_full_scores(DATA / "ml2_research")
    saved = pd.read_parquet(DATA / "tail_research.parquet")
    fields = KEYS + ["fold", "fwd_end_5", "fwd_5", "xs_5", "ml1", "base"]
    pd.testing.assert_frame_equal(original[fields], saved[fields], check_exact=True)
    if saved.fwd_end_5.max() >= START:
        raise ValueError("검증 기간과 연구 결과 중복")
    weights = {k: w for k, w in runs if w["context"] == "base"}
    log("기존 입력 자료를 다시 계산한다. 운영 파일과 11~13차 실험 자료는 그대로 둔다.")
    data = build_all()
    data = data[data.date <= END]
    tail, tcols = tail_data(data)
    data = data[data.value >= MIN_VALUE]
    cols = feature_columns(data)
    if len(cols) != 43:
        raise ValueError("ML1 입력 변경")
    parts = build_panel(pd.read_parquet(DATA / "prices.parquet", filters=[("date", "<=", END)]),
                        pd.read_parquet(DATA / "flows.parquet", filters=[("date", "<=", END)]))
    panel = parts[0]
    d = prepare(data, *parts)
    del parts, data
    log(f"대상 {len(d):,}건 · 기준일 {d.date.max():%Y-%m-%d}")
    scores, history = [], []
    for fold, old in saved.groupby("fold"):
        result, info = replay_fold(d, cols, tail, tcols, panel, old, weights[fold], fold)
        scores.append(result)
        history.append(info)
    data = pd.concat(scores, ignore_index=True)
    path = OUT / "predictions.parquet"
    if args.verify:
        pd.testing.assert_frame_equal(data, pd.read_parquet(path), check_exact=True)
    else:
        data.to_parquet(path, index=False)
    sources = ["prices.parquet", "flows.parquet", "tail_research.parquet", "regime_replay/predictions.parquet"]
    sources += [f"ml2_research/fold{n}/base/ml2.json" for n in (1, 2)]
    manifest = {"folds": history, "sha256": {name: digest(DATA / name) for name in sources}}
    target = OUT / "manifest.json"
    if args.verify:
        if manifest != json.loads(target.read_text(encoding="utf-8")):
            raise ValueError("원본 파일 또는 모델 복원 내역이 변경됨")
        log(f"독립 재실행과 점수·정답·입력 해시 일치 · {len(data):,}건")
        return
    target.write_text(json.dumps(manifest, indent=2, allow_nan=False), encoding="utf-8")
    log(f"복원 및 후속 평가용 예측 저장 · {len(data):,}건 · {data.date.nunique()}일")


if __name__ == "__main__":
    main()
