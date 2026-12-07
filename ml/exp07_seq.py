"""7차 실험: ML2 — 최근 60거래일 흐름을 보는 어텐션(Transformer) 모델 vs ML1(LightGBM).

설계는 실행 전에 고정 (봉인 구간을 보며 고치지 않는다):
  대상·정답: ML1과 같음 — 거래대금 10억+ 종목, t+1 시가 매수 → t+5 종가의 '그날 대상 평균 대비 초과수익 > 0'
  입력(ML2): 종목별 최근 60거래일 × 9개 일별 값 (등락률·시장 대비 등락률·몸통·변동폭·갭·거래대금 배수·개인/외국인/기관 순매수 강도)
             + 그날 단면 순위 11개 (ML1의 *_rk와 같음)
  모델(ML2): 일별 값 → 32차원 투영 + 위치 임베딩 → Transformer 인코더 2층(4헤드) → 마지막 날 + 평균 풀링 → 순위와 합쳐 → 출력
  학습: 연구 기간(봉인 구간 전, 라벨 겹침 purge) / 조기 종료 = 연구 기간 마지막 10% 날짜(검증 AUC)
  비교: 같은 데이터·같은 분할로 ML1(LightGBM, 운영과 같은 설정)을 다시 학습해 함께 채점, 그리고 둘의 순위 평균(앙상블)
  채점: 봉인 구간(2026-05-27~) — 일별 AUC(부트스트랩 95% 구간), 상위·하위 10% 5일 초과수익, IC
정규화는 학습 구간에서만 구한 값으로 한다 (클리핑 범위·표준편차).
결과: reports/07_seq.md
"""
from __future__ import annotations

import datetime as dt
import os
import time
import warnings

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
warnings.filterwarnings("ignore")

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

from common import COST, DATA, ROOT, lockbox_start, research_universe
from dataset import H, RANK_COLS, feature_columns
from evaluate import ic, top_decile
from exp06_lockbox import MIN_VALUE, PARAMS, build_all

L = 60  # 시퀀스 길이 (거래일)
SEQ_COLS = ["r", "mr", "body", "range", "gap", "vr", "ind", "frg", "inst"]
SEED = int(os.environ.get("ML2_SEED", "7"))
EPOCHS = int(os.environ.get("ML2_EPOCHS", "8"))
BATCH = 512


def log(msg: str) -> None:
    print(f"[{dt.datetime.now():%H:%M:%S}] {msg}", flush=True)


def build_panel(p: pd.DataFrame, flows: pd.DataFrame):
    """종목 × 날짜 × 일별 값 (float32). 없는 날은 0 + 유효 표시 없음 → 0으로 둔다."""
    p = p.sort_values(["code", "date"]).reset_index(drop=True)
    m = p.merge(flows[["date", "code", "ind_val", "frg_val", "inst_val"]], on=["date", "code"], how="left")
    g = m.groupby("code", sort=False)
    v = pd.DataFrame({"date": m["date"], "code": m["code"]})
    r = m["ret"].clip(-0.3, 0.3)
    v["r"] = r
    ok = ~m["suspended"].astype(bool)
    day_mean = r.where(ok).groupby(m["date"]).transform("mean")
    v["mr"] = r - day_mean
    v["body"] = ((m["adj_close"] - m["adj_open"]) / m["adj_open"]).clip(-0.3, 0.3)
    prev = g["adj_close"].shift(1)
    v["range"] = ((m["adj_high"] - m["adj_low"]) / prev).clip(0, 0.6)
    v["gap"] = (m["adj_open"] / prev - 1).clip(-0.3, 0.3)
    base = g["value"].transform(lambda s: s.shift(1).rolling(20, min_periods=10).median())
    v["vr"] = (np.log1p(m["value"]) - np.log1p(base)).clip(-5, 5)
    val = m["value"].replace(0, np.nan)
    for inv, col in (("ind", "ind_val"), ("frg", "frg_val"), ("inst", "inst_val")):
        v[inv] = (m[col].fillna(0) / val).clip(-1, 1)
    v.loc[~ok, SEQ_COLS] = 0.0
    v[SEQ_COLS] = v[SEQ_COLS].replace([np.inf, -np.inf], np.nan).fillna(0.0)

    dates = np.array(sorted(v["date"].unique()))
    codes = np.array(sorted(v["code"].unique()))
    di = {d: i for i, d in enumerate(dates)}
    ci = {c: i for i, c in enumerate(codes)}
    panel = np.zeros((len(codes), len(dates), len(SEQ_COLS)), dtype=np.float32)
    panel[v["code"].map(ci).to_numpy(), v["date"].map(di).to_numpy()] = v[SEQ_COLS].to_numpy(np.float32)
    return panel, di, ci


class Batches:
    """(종목, 날짜) 색인 → 배치마다 패널에서 60일 창을 잘라 온다 (메모리 절약)."""

    def __init__(self, panel, ci_idx, di_idx, tab, y=None, shuffle=False, scale=None):
        self.panel, self.c, self.d, self.tab, self.y = panel, ci_idx, di_idx, tab, y
        self.shuffle = shuffle
        self.scale = scale
        self.order = np.arange(len(ci_idx))
        self.off = np.arange(-L + 1, 1)

    def __len__(self):
        return int(np.ceil(len(self.c) / BATCH))

    def epoch(self, rng):
        if self.shuffle:
            rng.shuffle(self.order)

    def get(self, i):
        idx = self.order[i * BATCH : (i + 1) * BATCH]
        seq = self.panel[self.c[idx][:, None], self.d[idx][:, None] + self.off]
        if self.scale is not None:
            seq = seq / self.scale
        out = (seq, self.tab[idx])
        return out if self.y is None else (out, self.y[idx])


def make_model(n_tab: int):
    import tensorflow as tf
    from tensorflow import keras
    from tensorflow.keras import layers

    tf.random.set_seed(SEED)
    seq_in = keras.Input((L, len(SEQ_COLS)), name="seq")
    tab_in = keras.Input((n_tab,), name="tab")
    x = layers.Dense(32)(seq_in)
    pos = layers.Embedding(L, 32)(tf.range(L))
    x = x + pos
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
    return np.concatenate(out)


def daily_auc_ci(df: pd.DataFrame, score: str, y: str = "y", n_boot: int = 500, seed: int = 0):
    per = []
    for _, g in df.dropna(subset=[score]).groupby("date"):
        if g[y].nunique() == 2:
            per.append(roc_auc_score(g[y], g[score]))
    per = np.array(per)
    rng = np.random.default_rng(seed)
    boots = [rng.choice(per, len(per)).mean() for _ in range(n_boot)]
    return float(per.mean()), float(np.quantile(boots, 0.025)), float(np.quantile(boots, 0.975))


def bottom_decile(df: pd.DataFrame, score: str, target: str = "xs_5") -> float:
    per = df.dropna(subset=[score, target]).groupby("date").apply(lambda g: g.nsmallest(max(1, int(len(g) * 0.1)), score)[target].mean(), include_groups=False)
    return float(per.mean())


def main() -> None:
    import tensorflow as tf

    t0 = time.time()
    rng = np.random.default_rng(SEED)
    lb = lockbox_start(None)
    log("데이터 읽는 중 (ML1과 같은 피처·정답)")
    all_ = build_all()
    d = all_[all_["value"] >= MIN_VALUE].dropna(subset=["xs_5"]).copy()
    d["xs_5"] = d["fwd_5"] - d.groupby("date")["fwd_5"].transform("mean")
    d["y"] = (d["xs_5"] > 0).astype(np.float32)
    cols = feature_columns(d)
    del all_

    log("일별 흐름 패널 만드는 중")
    p = pd.read_parquet(DATA / "prices.parquet")
    flows = pd.read_parquet(DATA / "flows.parquet")
    panel, di, ci = build_panel(p, flows)
    del p, flows
    d["ci"] = d["code"].map(ci)
    d["di"] = d["date"].map(di)
    d = d[(d["di"] >= L - 1) & d["ci"].notna()].copy()
    d["ci"] = d["ci"].astype(int)
    d["di"] = d["di"].astype(int)
    log(f"패널 {panel.shape} ({panel.nbytes / 1e6:.0f}MB), 표본 {len(d):,}")

    research, box = d[d["date"] < lb].copy(), d[d["date"] >= lb].copy()
    rdates = sorted(research["date"].unique())
    cut = rdates[int(len(rdates) * 0.9)]
    train_end = rdates[-6]  # purge: 마지막 5일 라벨은 봉인 구간으로 넘어감
    fit = research[research["date"].isin([x for x in rdates if x < cut][:-6])]
    es = research[(research["date"] >= cut) & (research["date"] <= train_end)]
    if os.environ.get("ML2_SMOKE"):  # 코드 점검용 작은 표본 (보고서는 따로)
        fit, es = fit.sample(20000, random_state=0), es.sample(5000, random_state=0)
        box = box[box["date"].isin(sorted(box["date"].unique())[:30])].copy()
    log(f"학습 {fit['date'].min():%Y-%m-%d}~{fit['date'].max():%Y-%m-%d} ({len(fit):,}) · 조기종료 {es['date'].min():%Y-%m-%d}~{es['date'].max():%Y-%m-%d} ({len(es):,}) · 봉인 {box['date'].min():%Y-%m-%d}~{box['date'].max():%Y-%m-%d} ({len(box):,})")

    # ── ML1 (LightGBM, 운영과 같은 설정) ──
    log("ML1 학습")
    m1 = lgb.LGBMClassifier(**PARAMS)
    m1.fit(fit[cols], fit["y"], eval_set=[(es[cols], es["y"])], callbacks=[lgb.early_stopping(100, verbose=False)])
    box["ml1"] = m1.predict_proba(box[cols])[:, 1]
    log(f"ML1 나무 {m1.best_iteration_}개")

    # ── ML2 (어텐션) ──
    rank_cols = [f"{c}_rk" for c in RANK_COLS]
    tab = lambda df: df[rank_cols].fillna(0.5).to_numpy(np.float32)  # noqa: E731
    # 정규화: 학습 구간 날짜의 패널 값 표준편차 (학습 구간에서만)
    fit_days = np.unique(fit["di"].to_numpy())
    scale = panel[:, fit_days[0] : fit_days[-1] + 1].reshape(-1, len(SEQ_COLS)).std(axis=0).astype(np.float32)
    scale[scale == 0] = 1.0
    bfit = Batches(panel, fit["ci"].to_numpy(), fit["di"].to_numpy(), tab(fit), fit["y"].to_numpy(np.float32), shuffle=True, scale=scale)
    bes = Batches(panel, es["ci"].to_numpy(), es["di"].to_numpy(), tab(es), scale=scale)
    bbox = Batches(panel, box["ci"].to_numpy(), box["di"].to_numpy(), tab(box), scale=scale)
    model = make_model(len(rank_cols))
    best, best_auc, bad = None, -1.0, 0
    for ep in range(EPOCHS):
        bfit.epoch(rng)
        losses = []
        for i in range(len(bfit)):
            (seq, tb), yb = bfit.get(i)
            losses.append(model.train_on_batch([seq, tb], yb))
        es_pred = predict(model, bes)
        es_auc = daily_auc_ci(es.assign(p=es_pred), "p", n_boot=1)[0]
        log(f"ML2 {ep + 1}/{EPOCHS}회 · 손실 {np.mean(losses):.4f} · 조기종료 구간 일별 AUC {es_auc:.4f}")
        if es_auc > best_auc + 1e-4:
            best_auc, best, bad = es_auc, model.get_weights(), 0
        else:
            bad += 1
            if bad >= 2:
                break
    model.set_weights(best)
    box["ml2"] = predict(model, bbox)
    if not os.environ.get("ML2_SMOKE"):
        model.save(DATA / f"ml2_exp07_seed{SEED}.keras")

    # 앙상블: 같은 날 안 순위 평균
    box["ens"] = (box.groupby("date")["ml1"].rank(pct=True) + box.groupby("date")["ml2"].rank(pct=True)) / 2

    rows = []
    for name, col in (("ML1 LightGBM", "ml1"), ("ML2 어텐션", "ml2"), ("ML1+ML2 평균", "ens")):
        auc, lo, hi = daily_auc_ci(box, col)
        td = top_decile(box, col, "xs_5")
        bt = bottom_decile(box, col)
        icm, ict = ic(box, col, "xs_5")
        rows.append((name, auc, lo, hi, td["top_xs"], td["top_xs_net"], bt, td["top_xs"] - bt, icm, ict))
        log(f"{name}: AUC {auc:.4f} [{lo:.4f},{hi:.4f}] 상위 {td['top_xs']:+.2%} 하위 {bt:+.2%} IC {icm:.4f}")
    corr = box.groupby("date").apply(lambda g: g["ml1"].rank().corr(g["ml2"].rank()), include_groups=False).mean()

    # 월별 상위 10%
    box["month"] = box["date"].dt.strftime("%Y-%m")
    monthly = []
    for mth, g in box.groupby("month"):
        monthly.append((mth, *[top_decile(g, c, "xs_5")["top_xs"] for c in ("ml1", "ml2", "ens")]))

    L_ = [
        "# 7차 실험: ML2 (어텐션) vs ML1 (LightGBM)",
        "",
        f"- 실행: {dt.datetime.now():%Y-%m-%d %H:%M} · 소요 {(time.time() - t0) / 60:.0f}분 · TF {tf.__version__} · 시드 {SEED}",
        f"- 학습 ~{train_end:%Y-%m-%d} · 봉인 구간 {box['date'].min():%Y-%m-%d}~{box['date'].max():%Y-%m-%d} ({box['date'].nunique()}거래일, {len(box):,}건) — ML1·ML2 모두 같은 분할",
        f"- ML2 입력: 최근 {L}거래일 × {len(SEQ_COLS)}개({', '.join(SEQ_COLS)}) + 그날 순위 {len(rank_cols)}개 · 조기종료 구간 최고 일별 AUC {best_auc:.4f}",
        "- 주의: 이 봉인 구간은 ML1 최종 평가(6차)에서 한 번 본 구간이다. ML1·ML2 모두 이 구간을 보고 고치지 않았으므로 비교는 공정하지만, 최종 판단은 학습 이후 실전 기간(11/21~) 성적표로 한다.",
        "",
        "| 모델 | 일별 AUC [95% 구간] | 상위10% 5일 초과 | 비용 후 | 하위10% | 상위−하위 | IC (t) |",
        "|---|---|---:|---:|---:|---:|---:|",
    ]
    for name, auc, lo, hi, top, net, bt, spread, icm, ict in rows:
        L_.append(f"| {name} | {auc:.3f} [{lo:.3f}, {hi:.3f}] | {top:+.2%} | {net:+.2%} | {bt:+.2%} | {spread:+.2%}p | {icm:.3f} ({ict:.1f}) |")
    L_ += ["", f"- ML1·ML2 점수 순위상관(날짜 평균): {corr:.2f} — 낮을수록 서로 다른 것을 봄 (합치면 도움 될 여지)", "", "## 월별 상위10% 5일 초과", "", "| 월 | ML1 | ML2 | 평균 |", "|---|---:|---:|---:|"]
    for mth, a, b, c in monthly:
        L_.append(f"| {mth} | {a:+.2%} | {b:+.2%} | {c:+.2%} |")
    out = ROOT / "reports" / ("07_seq_smoke.md" if os.environ.get("ML2_SMOKE") else "07_seq.md")
    out.write_text("\n".join(L_) + "\n", encoding="utf-8")
    log(f"보고서: {out}")


if __name__ == "__main__":
    main()
