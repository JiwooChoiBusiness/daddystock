"""ML3 일별 LambdaRank, ML4 같은 날 하위·중간·상위 분류. 운영 모델과 분리한 비교용."""
from __future__ import annotations

import hashlib
import json

import lightgbm as lgb
import numpy as np
import pandas as pd

from common import DATA, REPO
from dataset import feature_columns
from exp06_lockbox import MIN_VALUE
from ml2_inputs import L, with_krx_rank
from train_final import flatten_tree

PARAMS = dict(learning_rate=0.04, num_leaves=15, min_child_samples=300, colsample_bytree=0.8,
              reg_lambda=5.0, n_estimators=300, verbosity=-1, n_jobs=4, random_state=7,
              deterministic=True, force_col_wise=True)
KEYS = ["date", "code"]


def prepare(data: pd.DataFrame):
    """기존 43개 열만 허용하고 1일 순위는 거래소 등락률로 계산한다."""
    features = json.loads((REPO / "lib/ml/model.json").read_text(encoding="utf-8"))["features"]
    if set(features) != set(feature_columns(data)) or len(features) != 43:
        raise ValueError("ML3·4 학습 입력 변경")
    cols = ["krx_ret_1_rk" if c == "ret_1_rk" else c for c in features]
    prices = pd.read_parquet(DATA / "prices.parquet", filters=[("date", "<=", data.date.max())],
                             columns=["date", "code", "ret", "name", "value", "suspended"])
    start = sorted(prices.date.unique())[L - 1]
    d = data[(data.value >= MIN_VALUE) & (data.date >= start)]
    d = with_krx_rank(d, prices)
    d["xs_5"] = d.fwd_5 - d.groupby("date").fwd_5.transform("mean")
    out = d[KEYS + cols + ["fwd_5", "fwd_end_5", "xs_5"]]
    return out.sort_values(KEYS).reset_index(drop=True), cols


def targets(frame):
    """동점은 코드 순. 한 날짜의 확정 수익률을 내림차순으로 놓고 정수 경계에서 자른다."""
    if (frame.empty or frame.duplicated(KEYS).any() or not np.isfinite(frame.fwd_5).all()
            or not pd.MultiIndex.from_frame(frame[KEYS]).is_monotonic_increasing):
        raise ValueError("날짜·종목 순서 또는 확정 수익률 오류")
    by_day = frame.groupby("date", sort=False).fwd_5
    sizes = by_day.size().to_numpy()
    if sizes.min() < 20:
        raise ValueError("상위 5% 학습 표본 부족")
    n = by_day.transform("size").to_numpy()
    pos = by_day.rank(ascending=False, method="first").to_numpy()
    relevance = np.select([pos <= n // 20, pos <= n // 10, pos <= n * 3 // 10,
                           pos <= n - n * 3 // 10, pos <= n - n // 10], [5, 4, 3, 2, 1], 0)
    classes = np.select([pos <= n // 10, pos > n - n // 10], [2, 0], 1)
    return sizes, relevance, classes


def train(fit, es, cols, cutoff):
    for part, limit in ((fit, es.date.min()), (es, cutoff)):
        if not ((part.date < part.fwd_end_5) & (part.fwd_end_5 < limit)).all():
            raise ValueError("미확정 정답이 학습 또는 조기 종료에 포함됨")
    sizes, relevance, classes = targets(fit)
    val_sizes, val_rank, val_class = targets(es)
    k = max(1, int(np.median(sizes) // 10))
    x, valid = fit[cols], es[cols]
    ranker = lgb.LGBMRanker(**PARAMS, objective="lambdarank", lambdarank_truncation_level=k + 3)
    ranker.fit(x, relevance, group=sizes, eval_set=[(valid, val_rank)], eval_group=[val_sizes],
               eval_at=[k], callbacks=[lgb.early_stopping(40, verbose=False)])
    classifier = lgb.LGBMClassifier(**PARAMS, objective="multiclass", num_class=3)
    classifier.fit(x, classes, eval_set=[(valid, val_class)], eval_metric="multi_logloss",
                   callbacks=[lgb.early_stopping(40, verbose=False)])
    if list(classifier.classes_) != [0, 1, 2]:
        raise ValueError("ML4 분류 순서 불일치")
    print(f"정답 ~{es.fwd_end_5.max():%Y-%m-%d} · ML3 NDCG@{k} {ranker.best_iteration_}회 "
          f"· ML4 {classifier.best_iteration_}회", flush=True)
    return ranker, classifier


def predict(models, frame, cols):
    ranker, classifier = models
    scores = frame[KEYS + ["xs_5", "fwd_5", "fwd_end_5"]].copy()
    scores["ml3"] = ranker.predict(frame[cols])
    proba = classifier.predict_proba(frame[cols])
    scores[["risk", "middle", "ml4"]] = proba
    if not np.isfinite(scores[["ml3", "risk", "middle", "ml4"]]).all().all():
        raise ValueError("ML3·4 예측 누락")
    return scores


def export(models, es, latest, cols, candidate=None):
    scores = predict(models, latest, cols)
    versions = {}
    for key, model, n in zip(("ml3", "ml4"), models, (1, 3)):
        dump = model.booster_.dump_model()
        if dump["feature_names"] != cols or dump["num_tree_per_iteration"] != n:
            raise ValueError("내보내기 열 또는 분류 개수 불일치")
        trees = [flatten_tree(t) for t in dump["tree_info"]]
        payload = dict(kind=key, trainedThrough=str(es.date.max().date()),
                       labelsThrough=str(es.fwd_end_5.max().date()), features=cols, minValue=MIN_VALUE,
                       forests=[trees[i::n] for i in range(n)])
        digest = hashlib.sha256(json.dumps(payload, sort_keys=True, allow_nan=False).encode()).hexdigest()
        versions[key] = payload["version"] = key + "-" + digest[:12]
        out = (candidate if candidate is not None else REPO / "lib/ml") / f"{key}.json"
        out.write_text(json.dumps(payload, separators=(",", ":"), allow_nan=False), encoding="utf-8")
        print(f"{key} {payload['version']} · {out.stat().st_size:,} bytes")
    # 전체 이력과 최근 130일 계산 차이 및 동일 입력에서의 추론 차이를 따로 검증한다.
    rows = scores[["code", "ml3", "ml4", "middle", "risk"]].copy()
    rows["x"] = latest[cols].astype(object).where(latest[cols].notna(), None).values.tolist()
    parity = (candidate if candidate is not None else DATA) / "parity_tail.json"
    parity.write_text(json.dumps(dict(date=latest.date.max().strftime("%Y%m%d"),
        versions=versions, rows=rows.to_dict("records")), allow_nan=False), encoding="utf-8")
