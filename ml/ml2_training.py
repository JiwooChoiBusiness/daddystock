"""실험·후보 내보내기가 같은 ML2 구조, 초기화, 스케일러와 조기 종료를 사용한다."""
from __future__ import annotations

import datetime as dt
import os

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
# Windows에서는 pandas·LightGBM보다 먼저 TensorFlow를 초기화한다.
from tensorflow import keras
from tensorflow.keras import layers

import numpy as np

from evaluate import daily_auc
from ml2_inputs import Batches, L, SEQ_COLS, fit_scale

SEED = int(os.environ.get("ML2_SEED", "7"))
EPOCHS = int(os.environ.get("ML2_EPOCHS", "8"))


def log(msg: str) -> None:
    print(f"[{dt.datetime.now():%H:%M:%S}] {msg}", flush=True)


@keras.utils.register_keras_serializable(package="daddystock")
class PositionEmbedding(layers.Layer):
    def build(self, input_shape):
        self.pos = self.add_weight(name="pos", shape=(input_shape[1], input_shape[2]), initializer="random_normal")

    def call(self, x):
        return x + self.pos


def make_model(n_tab: int, seed: int = SEED):
    keras.backend.clear_session()
    keras.utils.set_random_seed(seed)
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


def predict(model, b: Batches) -> np.ndarray:
    out = []
    for i in range(len(b)):
        (seq, tab) = b.get(i)
        out.append(model.predict_on_batch([seq, tab]).reshape(-1))
    scores = np.concatenate(out)
    if not np.isfinite(scores).all():
        raise ValueError("ML2 예측값 오류")
    return scores


def train(panel, fit, es, variant="base", epochs=EPOCHS, seed=SEED):
    if fit.empty or es.empty or epochs < 1:
        raise ValueError("ML2 학습 또는 조기 종료 구간이 비어 있음")
    if fit["fwd_end_5"].max() >= es["date"].min():
        raise ValueError("ML2 학습 정답과 조기 종료 날짜 겹침")
    if any(df[["y", "fwd_end_5"]].isna().any().any() for df in (fit, es)):
        raise ValueError("ML2 미확정 정답")
    scale = fit_scale(panel, fit)
    batches = Batches(panel, fit, scale, variant, train=True)
    validation = Batches(panel, es, scale, variant)
    model = make_model(batches.tab.shape[1], seed)
    rng = np.random.default_rng(seed)
    best, best_auc, best_epoch = None, -1.0, 0
    for epoch in range(1, epochs + 1):
        batches.epoch(rng)
        model.reset_metrics()
        for i in range(len(batches)):
            (seq, tab), y = batches.get(i)
            loss = model.train_on_batch([seq, tab], y)
            if not np.isfinite(loss):
                raise ValueError("ML2 학습 손실 오류")
            if (i + 1) % 200 == 0:
                log(f"{variant} {epoch}/{epochs}회 · 배치 {i + 1}/{len(batches)}")
        auc = daily_auc(es.assign(p=predict(model, validation)), "p", "y")
        if not np.isfinite(auc):
            raise ValueError("ML2 조기 종료 AUC 계산 불가")
        log(f"{variant} {epoch}/{epochs}회 · 손실 {float(loss):.4f} · 조기 종료 일별 AUC {auc:.4f}")
        if auc > best_auc + 1e-4:
            best, best_auc, best_epoch = model.get_weights(), auc, epoch
        elif epoch - best_epoch >= 2:
            break
    model.set_weights(best)
    return model, scale, best_auc, best_epoch
