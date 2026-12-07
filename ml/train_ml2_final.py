"""ML2(어텐션) 최종 학습 → 앱용 가중치 내보내기 (그림자 운영용 — 화면에는 아직 안 씀).

- 7차 실험(exp07_seq.py)과 같은 구조·입력·정답. 학습 범위는 ML1 최종 모델과 같게(~2026-11-20, 라벨 겹침 purge)
  → 2026-11-21 이후가 두 모델 모두 처음 보는 '실전 비교' 기간이 된다.
- 내보내기: lib/ml/ml2.json (층별 가중치·정규화 값), 대조용 ml/data/parity_ml2.json
  (마지막 날 종목별 점수 + 몇 종목의 실제 입력·출력 — TypeScript 계산과 맞춰 보기용)
"""
from __future__ import annotations

import json
import os

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
import tensorflow as _tf  # noqa: E402,F401 — 윈도우: pandas·pyarrow·lightgbm보다 먼저 불러야 DLL 초기화 오류가 안 남

import numpy as np
import pandas as pd

from common import DATA, REPO
from dataset import RANK_COLS, feature_columns
from exp06_lockbox import MIN_VALUE, build_all
from exp07_seq import EPOCHS, L, SEED, SEQ_COLS, Batches, build_panel, daily_auc_ci, log, predict

TRAINED_THROUGH = pd.Timestamp(os.environ.get("ML2_THROUGH", "2026-11-20"))


def make_model(n_tab: int):
    """exp07과 같은 구조 — 단, 위치 임베딩을 학습되는 정식 층으로 (exp07은 무작위 고정값이 그래프 상수로 들어가 내보낼 수 없었음)"""
    import tensorflow as tf
    from tensorflow import keras
    from tensorflow.keras import layers

    class PositionEmbedding(layers.Layer):
        def build(self, input_shape):
            self.pos = self.add_weight(name="pos", shape=(input_shape[1], input_shape[2]), initializer="random_normal")

        def call(self, x):
            return x + self.pos

    tf.random.set_seed(SEED)
    seq_in = keras.Input((L, len(SEQ_COLS)), name="seq")
    tab_in = keras.Input((n_tab,), name="tab")
    x = layers.Dense(32)(seq_in)
    x = PositionEmbedding(name="position")(x)
    for _ in range(2):
        a = layers.MultiHeadAttention(num_heads=4, key_dim=8, dropout=0.1)(x, x)
        x = layers.LayerNormalization()(x + layers.Dropout(0.1)(a))
        f = layers.Dense(64, activation="gelu")(x)
        f = layers.Dense(32)(f)
        x = layers.LayerNormalization()(x + layers.Dropout(0.1)(f))
    last = x[:, -1, :]
    avg = layers.GlobalAveragePooling1D()(x)
    h = layers.Concatenate()([last, avg, tab_in])
    h = layers.Dense(32, activation="gelu")(h)
    h = layers.Dropout(0.2)(h)
    out = layers.Dense(1, activation="sigmoid")(h)
    m = keras.Model([seq_in, tab_in], out)
    m.compile(optimizer=keras.optimizers.Adam(1e-3), loss="binary_crossentropy")
    return m


def export_weights(model, scale: np.ndarray, rank_cols: list[str], trained_through: str) -> dict:
    from tensorflow.keras import layers as kl

    dense = [l for l in model.layers if isinstance(l, kl.Dense)]
    mha = [l for l in model.layers if isinstance(l, kl.MultiHeadAttention)]
    ln = [l for l in model.layers if isinstance(l, kl.LayerNormalization)]
    emb = [l for l in model.layers if l.name == "position"]
    assert len(dense) == 1 + 2 * len(mha) + 2 and len(ln) == 2 * len(mha) and len(emb) == 1, (len(dense), len(mha), len(ln), len(emb))
    r = lambda a: np.round(np.asarray(a, dtype=np.float64), 7).tolist()  # noqa: E731
    dw = lambda l: {"w": r(l.kernel.numpy()), "b": r(l.bias.numpy())}  # noqa: E731
    blocks = []
    for i, m in enumerate(mha):
        w = {v.path.split("/")[-2] + "/" + v.path.split("/")[-1]: v.numpy() for v in m.weights}
        q, k, v, o = (w[f"{n}/kernel"] for n in ("query", "key", "value", "attention_output"))
        qb, kb, vb, ob = (w[f"{n}/bias"] for n in ("query", "key", "value", "attention_output"))
        blocks.append({
            "q": {"w": r(q), "b": r(qb)}, "k": {"w": r(k), "b": r(kb)}, "v": {"w": r(v), "b": r(vb)}, "o": {"w": r(o), "b": r(ob)},
            "ln1": {"g": r(ln[2 * i].gamma.numpy()), "b": r(ln[2 * i].beta.numpy()), "eps": float(ln[2 * i].epsilon)},
            "ff1": dw(dense[1 + 2 * i]), "ff2": dw(dense[2 + 2 * i]),
            "ln2": {"g": r(ln[2 * i + 1].gamma.numpy()), "b": r(ln[2 * i + 1].beta.numpy()), "eps": float(ln[2 * i + 1].epsilon)},
        })
    return {
        "version": pd.Timestamp.now().strftime("%Y%m%d"),
        "trainedThrough": trained_through,
        "L": L,
        "seqCols": SEQ_COLS,
        "rankCols": rank_cols,
        "minValue": MIN_VALUE,
        "scale": r(scale),
        "proj": dw(dense[0]),
        "pos": r(emb[0].pos.numpy()),
        "blocks": blocks,
        "head": dw(dense[-2]),
        "out": dw(dense[-1]),
    }


def main() -> None:
    rng = np.random.default_rng(SEED)
    log("데이터 읽는 중")
    all_ = build_all()
    d = all_[all_["value"] >= MIN_VALUE].copy()
    del all_
    lab = d.dropna(subset=["xs_5"]).copy()
    lab["xs_5"] = lab["fwd_5"] - lab.groupby("date")["fwd_5"].transform("mean")
    lab["y"] = (lab["xs_5"] > 0).astype(np.float32)
    _ = feature_columns(lab)

    log("일별 흐름 패널")
    p = pd.read_parquet(DATA / "prices.parquet")
    flows = pd.read_parquet(DATA / "flows.parquet")
    panel, di, ci = build_panel(p, flows)
    del p, flows
    for df in (d, lab):
        df["ci"] = df["code"].map(ci)
        df["di"] = df["date"].map(di)
    lab = lab[(lab["di"] >= L - 1) & lab["ci"].notna() & (lab["date"] <= TRAINED_THROUGH)].copy()
    lab[["ci", "di"]] = lab[["ci", "di"]].astype(int)
    dates = sorted(lab["date"].unique())
    train_end = dates[-6]  # purge
    cut = dates[int(len(dates) * 0.9)]
    fit = lab[lab["date"].isin([x for x in dates if x < cut][:-6])]
    es = lab[(lab["date"] >= cut) & (lab["date"] <= train_end)]
    log(f"학습 {fit['date'].min():%Y-%m-%d}~{fit['date'].max():%Y-%m-%d} ({len(fit):,}) · 조기종료 {es['date'].min():%Y-%m-%d}~{es['date'].max():%Y-%m-%d} ({len(es):,})")

    rank_cols = [f"{c}_rk" for c in RANK_COLS]
    tab = lambda df: df[rank_cols].fillna(0.5).to_numpy(np.float32)  # noqa: E731
    fit_days = np.unique(fit["di"].to_numpy())
    scale = panel[:, fit_days[0] : fit_days[-1] + 1].reshape(-1, len(SEQ_COLS)).std(axis=0).astype(np.float32)
    scale[scale == 0] = 1.0
    bfit = Batches(panel, fit["ci"].to_numpy(), fit["di"].to_numpy(), tab(fit), fit["y"].to_numpy(np.float32), shuffle=True, scale=scale)
    bes = Batches(panel, es["ci"].to_numpy(), es["di"].to_numpy(), tab(es), scale=scale)
    model = make_model(len(rank_cols))
    best, best_auc, bad = None, -1.0, 0
    for ep in range(EPOCHS):
        bfit.epoch(rng)
        losses = []
        for i in range(len(bfit)):
            (seq, tb), yb = bfit.get(i)
            losses.append(model.train_on_batch([seq, tb], yb))
        auc = daily_auc_ci(es.assign(p=predict(model, bes)), "p", n_boot=1)[0]
        log(f"{ep + 1}/{EPOCHS}회 · 손실 {np.mean(losses):.4f} · 조기종료 AUC {auc:.4f}")
        if auc > best_auc + 1e-4:
            best_auc, best, bad = auc, model.get_weights(), 0
        else:
            bad += 1
            if bad >= 2:
                break
    model.set_weights(best)

    out = export_weights(model, scale, rank_cols, f"{pd.Timestamp(dates[-1]):%Y-%m-%d}")
    out["esAuc"] = round(best_auc, 4)
    path = REPO / "lib" / "ml" / "ml2.json"
    path.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    log(f"내보냄: {path} ({path.stat().st_size / 1e6:.2f}MB) · 조기종료 AUC {best_auc:.4f}")

    # 대조용: 마지막 날 전 종목 점수 + 앞 5종목의 입력·출력
    last = d["date"].max()
    snap = d[(d["date"] == last) & d["ci"].notna()].copy()
    snap[["ci", "di"]] = snap[["ci", "di"]].astype(int)
    b = Batches(panel, snap["ci"].to_numpy(), snap["di"].to_numpy(), tab(snap), scale=scale)
    snap["p2"] = predict(model, b)
    (seq, tb) = Batches(panel, snap["ci"].to_numpy()[:5], snap["di"].to_numpy()[:5], tab(snap.iloc[:5]), scale=scale).get(0)
    samples = [{"code": c, "seq": np.round(seq[i], 7).tolist(), "tab": np.round(tb[i], 7).tolist(), "out": float(model.predict_on_batch([seq[i : i + 1], tb[i : i + 1]])[0, 0])} for i, c in enumerate(snap["code"].iloc[:5])]
    (DATA / "parity_ml2.json").write_text(json.dumps({"date": f"{last:%Y%m%d}", "rows": snap[["code", "p2"]].to_dict("records"), "samples": samples}), encoding="utf-8")
    log(f"대조 파일: {last:%Y-%m-%d} {len(snap)}종목")


if __name__ == "__main__":
    main()
