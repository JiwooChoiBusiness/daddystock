"""ML2 후보를 로컬에 내보낸다. 운영 가중치와 기존 대조 파일은 건드리지 않는다."""
from __future__ import annotations

import hashlib
import json
import os

from ml2_training import SEED, log, predict, train

import numpy as np
import pandas as pd

from common import DATA
from cv import split_evaluation
from exp06_lockbox import MIN_VALUE, build_all
from ml2_inputs import Batches, CONTEXT, KRX_TAB_COLS, L, SEQ_COLS, TAB_COLS, build_panel, prepare, with_krx_rank


def export_weights(model, scale: np.ndarray, variant: str, es: pd.DataFrame) -> dict:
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
        "trainedThrough": str(es["date"].max().date()),
        "labelsThrough": str(es["fwd_end_5"].max().date()),
        "context": variant,
        "L": L,
        "seqCols": SEQ_COLS,
        "rankCols": KRX_TAB_COLS if "krx_ret_1_rk" in es else TAB_COLS,
        "minValue": MIN_VALUE,
        "scale": r(scale),
        "proj": dw(dense[0]),
        "pos": r(emb[0].pos.numpy()),
        "blocks": blocks,
        "head": dw(dense[-2]),
        "out": dw(dense[-1]),
    }


def save_candidate(folder, model, scale, variant, es, auc, epoch, panel, snap):
    """모델과 원본 시세 대조 표본을 같은 버전으로 저장한다."""
    out = export_weights(model, scale, variant, es)
    out.update(esAuc=round(auc, 5), bestEpoch=epoch, seed=SEED)
    digest = hashlib.sha256(json.dumps(out, sort_keys=True, allow_nan=False).encode()).hexdigest()
    out["version"] = f"ml2-{variant}-{digest[:12]}"
    save_parity(folder, out, model, scale, panel, snap)


def save_parity(folder, out, model, scale, panel, snap):
    variant = out["context"]
    last = snap["date"].max()
    snap = snap[snap["date"] == last].sort_values("code").copy()
    batches = Batches(panel, snap, scale, variant)
    snap["p2"] = predict(model, batches)
    seq, tab = batches.get(0)
    samples = [{"code": r.code, "seq": seq[i].tolist(), "tab": tab[i].tolist(), "out": r.p2}
               for i, r in enumerate(snap.head(5).itertuples())]
    parity = {"date": f"{last:%Y%m%d}", "version": out["version"],
              "rows": snap[["code", "p2"]].to_dict("records"), "samples": samples}
    folder.mkdir(parents=True, exist_ok=True)
    for name, data in (("ml2.json", out), ("parity_ml2.json", parity)):
        (folder / name).write_text(json.dumps(data, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    log(f"{out['version']} · 대조 {last:%Y-%m-%d} {len(snap)}종목 · {folder}")


def main(candidate=None):
    through = pd.Timestamp(os.environ.get("ML2_THROUGH", "2026-11-20"))
    variant = os.environ.get("ML2_VARIANT", "base")
    if variant not in CONTEXT:
        raise ValueError("ML2_VARIANT는 base, breadth, flow 중 선택")
    all_ = build_all()
    data = all_[all_["value"] >= MIN_VALUE].copy()
    del all_
    prices = pd.read_parquet(DATA / "prices.parquet")
    data = with_krx_rank(data, prices)
    parts = build_panel(prices, pd.read_parquet(DATA / "flows.parquet"))
    d = prepare(data, *parts)
    # 경계는 신호일이 아니라 정답까지 확인할 수 있었던 거래일의 끝이다.
    fit, es, _ = split_evaluation(d, through + pd.Timedelta(days=1))
    model, scale, auc, epoch = train(parts[0], fit, es, variant)
    folder = candidate if candidate is not None else DATA / "ml2_candidate" / variant
    save_candidate(folder, model, scale, variant, es, auc, epoch, parts[0], d)


if __name__ == "__main__":
    main()
