"""최종 모델 학습 → 앱용 내보내기 (봉인 구간 평가를 마친 뒤 실행).

- 방향: LightGBM 5일 초과수익>0 (거래대금 10억+), 학습 = 전체 데이터(라벨 겹침 purge), 조기 종료 = 마지막 10%
  앱에서는 '그날 10억+ 종목 중 점수 상위 10% / 하위 10%' 등급만 쓴다 (확률 %는 그림자 운영으로 보정 검증 후).
- 범위: 경험분포 × 20일 변동성 — 표준화 5일 수익률의 분위수 상수
- 내보내기: lib/ml/model.json (나무 배열을 평평하게), 대조용 ml/data/parity.json (마지막 날 Python 피처·점수)
"""
from __future__ import annotations

import hashlib
import json

import lightgbm as lgb
import numpy as np
import pandas as pd

from common import DATA, REPO
from dataset import RANK_COLS, feature_columns
from exp06_lockbox import MIN_VALUE, PARAMS, build_all

TAUS = (0.1, 0.25, 0.5, 0.75, 0.9)


def flatten_tree(t: dict) -> dict:
    """LightGBM dump_model의 중첩 트리 → 배열 (자식 >=0 내부노드, <0 이면 ~리프번호)"""
    feat, thr, dleft, miss, left, right, leaves, ivals = [], [], [], [], [], [], [], []

    def visit(n) -> int:
        if "leaf_index" in n or "leaf_value" in n and "split_feature" not in n:
            leaves.append(n["leaf_value"])
            return ~(len(leaves) - 1)
        i = len(feat)
        feat.append(n["split_feature"]); thr.append(n["threshold"]); dleft.append(1 if n["default_left"] else 0)
        ivals.append(n["internal_value"])  # 이 가지에 온 학습 표본의 평균 출력 — 종목별 '무엇이 점수를 움직였나' 계산용
        miss.append({"None": 0, "Zero": 1, "NaN": 2}[n["missing_type"]])
        assert n["decision_type"] == "<=", n["decision_type"]
        left.append(0); right.append(0)
        left[i] = visit(n["left_child"])
        right[i] = visit(n["right_child"])
        return i

    root = visit(t["tree_structure"])
    if root < 0:  # 리프 하나뿐인 트리
        return {"f": [], "t": [], "d": [], "m": [], "l": [], "r": [], "v": leaves, "iv": []}
    return {"f": feat, "t": thr, "d": dleft, "m": miss, "l": left, "r": right, "v": leaves, "iv": ivals}


def main(candidate=None) -> None:
    all_ = build_all()
    d = all_[all_["value"] >= MIN_VALUE].dropna(subset=["xs_5"]).copy()
    d["xs_5"] = d["fwd_5"] - d.groupby("date")["fwd_5"].transform("mean")
    d["y"] = (d["xs_5"] > 0).astype(int)
    cols = feature_columns(d)
    dates = sorted(d["date"].unique())
    cut = dates[int(len(dates) * 0.9)]
    fit = d[d["date"].isin([x for x in dates if x < cut][:-6])]
    es = d[d["date"] >= cut]
    m = lgb.LGBMClassifier(**PARAMS)
    m.fit(fit[cols], fit["y"], eval_set=[(es[cols], es["y"])], callbacks=[lgb.early_stopping(100, verbose=False)])
    dump = m.booster_.dump_model()
    assert dump["feature_names"] == cols
    trees = [flatten_tree(t) for t in dump["tree_info"]]

    r = all_.dropna(subset=["fwd_5", "vol20"])
    z = (r["fwd_5"] / (r["vol20"] * np.sqrt(5))).replace([np.inf, -np.inf], np.nan).dropna()
    model = {
        "version": pd.Timestamp.now().strftime("%Y%m%d"),
        "trainedThrough": str(pd.Timestamp(dates[-1]).date()),
        "labelsThrough": str(es["fwd_end_5"].max().date()),
        "features": cols,
        "rankCols": RANK_COLS,
        "minValue": MIN_VALUE,
        "trees": trees,
        "rangeQuantiles": {str(t): float(np.quantile(z, t)) for t in TAUS},
        "lockbox": {"auc": 0.567, "topExcess5d": 0.0122, "bottomExcess5d": -0.0298, "rangeCoverage80": 0.783, "rangeCoverage50": 0.467},
    }
    if candidate is not None:
        # 기존 봉인 성적은 새 가중치에 귀속되지 않는다.
        del model["lockbox"], model["version"]
        digest = hashlib.sha256(json.dumps(model, sort_keys=True, allow_nan=False).encode()).hexdigest()
        model["version"] = "ml1-" + digest[:12]
    out = (candidate if candidate is not None else REPO / "lib" / "ml") / "model.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(model, separators=(",", ":")), encoding="utf-8")
    print(f"모델: 나무 {len(trees)}개, {out.stat().st_size / 1e6:.2f}MB, 학습 ~{dates[-1]:%Y-%m-%d}")

    # 대조용: 마지막 날 (전체 이력으로 계산한 '정답' 피처와 점수)
    last = all_["date"].max()
    snap = all_[(all_["date"] == last)].copy()
    snap["raw"] = m.predict_proba(snap[cols])[:, 1]
    rec = snap[["code", "value", "raw"] + cols].replace({np.nan: None}).to_dict("records")
    parity = (candidate if candidate is not None else DATA) / "parity.json"
    parity.write_text(json.dumps({"date": f"{last:%Y%m%d}", "rows": rec}, ensure_ascii=False), encoding="utf-8")
    print(f"대조 파일: {last:%Y-%m-%d} {len(rec)}종목")


if __name__ == "__main__":
    main()
