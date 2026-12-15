"""기존 모델 가중치를 고정하고 1일 등락률 순위의 동점 처리만 바꿔 재채점한다."""
from __future__ import annotations

from ml2_training import log, make_model, predict

import numpy as np
import pandas as pd
from tensorflow.keras import layers

from common import DATA, ROOT, research_universe
from dataset import RANK_COLS
from features import cross_section_ranks, price_features
from ml2_inputs import Batches, CONTEXT, KRX_TAB_COLS, TAB_COLS, build_panel, prepare, with_krx_rank
from ml2_report import NAMES, daily_scores, load_full_scores
from train_ml2_final import save_parity


def restore(weights):
    """학습 없이 내보낸 JSON의 값으로 Keras 순전파를 재구성한다."""
    if weights["rankCols"] != TAB_COLS:
        raise ValueError("기존 1일 수익률 순위 모델이 필요함")
    model = make_model(len(TAB_COLS) + 3, weights["seed"])
    model.get_layer("position").set_weights([np.asarray(weights["pos"])])
    dense = [weights["proj"]]
    norms, attention = [], []
    for block in weights["blocks"]:
        dense.extend([block["ff1"], block["ff2"]])
        norms.extend([block["ln1"], block["ln2"]])
        attention.append([np.asarray(block[key][field]) for key in "qkvo" for field in ("w", "b")])
    dense.extend([weights["head"], weights["out"]])
    for layer in model.layers:
        if isinstance(layer, layers.Dense):
            item = dense.pop(0)
            layer.set_weights([np.asarray(item["w"]), np.asarray(item["b"])])
        elif isinstance(layer, layers.LayerNormalization):
            item = norms.pop(0)
            layer.set_weights([np.asarray(item["g"]), np.asarray(item["b"])])
        elif isinstance(layer, layers.MultiHeadAttention):
            layer.set_weights(attention.pop(0))
    return model


def main():
    original, runs = load_full_scores(DATA / "ml2_research")
    filt = [("date", "<=", original.date.max())]
    prices = pd.read_parquet(DATA / "prices.parquet", filters=filt)
    features = price_features(prices)
    mask = research_universe(prices) & prices.date.isin(original.date.unique())
    ranks = cross_section_ranks(features.loc[mask], RANK_COLS)
    # 평가표의 breadth는 모델 점수다. prepare가 만드는 같은 이름의 입력과 분리한다.
    ranked = original[["date", "code", "fold", "fwd_5"]].merge(
        ranks[["date", "code", *TAB_COLS]], validate="one_to_one", how="left")
    parts = build_panel(prices, pd.read_parquet(DATA / "flows.parquet", filters=filt))
    d = prepare(with_krx_rank(ranked, prices), *parts)
    aligned = original.copy()
    for fold, weights in runs:
        variant = weights["context"]
        x = d[d.fold == fold]
        model = restore(weights)
        scale = np.asarray(weights["scale"], dtype=np.float32)
        old = x.drop(columns="krx_ret_1_rk")
        replay = predict(model, Batches(parts[0], old, scale, variant))
        expected = original[original.fold == fold]
        pd.testing.assert_frame_equal(x[["date", "code"]], expected[["date", "code"]])
        error = np.max(np.abs(replay - expected[variant].to_numpy()))
        if error >= 5e-5:
            raise ValueError(f"원본 재현 오차 {error}")
        log(f"{fold} {variant} 원본 복원 최대 오차 {error}")
        scores = predict(model, Batches(parts[0], x, scale, variant))
        aligned.loc[aligned.fold == fold, variant] = scores
        out = dict(weights, rankCols=KRX_TAB_COLS, version=weights["version"] + "-krx")
        folder = DATA / "ml2_rank_check" / f"fold{fold}" / variant
        save_parity(folder, out, model, scale, parts[0], x)
    before, _ = daily_scores(original)
    after, _ = daily_scores(aligned)
    lines = ["# ML2 일간 등락률 순위 대조", "",
             "두 구간의 학습 가중치를 고정하고, 1일 등락률 순위만 거래소 공시값 기준으로 바꿔 재계산했다. "
             "같은 값에는 평균 순위를 부여했다. 직전 시세가 없는 종목의 순위는 결측으로 유지했다.",
             "", "원래 학습·평가 결과는 11차 보고서에 보존했다. 이 표는 동일 표본의 입력 민감도 점검이다.",
             "", "| 입력 | 상위 10% 비용 후 원본 | 수정 후 | 상위 명단 교체 수 | 하위 명단 교체 수 |", "|---|---:|---:|---:|---:|"]
    for key in CONTEXT:
        def members(frame):
            order = frame.sort_values(["date", "code"]).groupby("date")[key]
            rank = order.rank(ascending=False, method="first")
            n = order.transform("size")
            return rank <= n // 10, rank > n - n // 10
        top, bottom = [int((a & ~b).sum()) for a, b in zip(members(original), members(aligned))]
        lines.append(f"| {NAMES[key]} | {before[key + '_net'].mean():+.3%} | {after[key + '_net'].mean():+.3%} | {top} | {bottom} |")
    lines += ["", "교체 수는 전체 신호일에서 원래 명단을 벗어난 종목 수의 합이다. JSON 내보내기 정밀도 차이도 포함된다."]
    (ROOT / "reports" / "11_rank_check.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
