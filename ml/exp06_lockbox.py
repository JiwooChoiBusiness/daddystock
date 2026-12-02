"""봉인 구간(lockbox) 최종 평가 — 단 한 번 실행. 후보와 통과 기준은 실행 전에 고정(README·2차 실험 결정).

후보
  방향: LightGBM 5거래일 초과수익>0 확률 + isotonic 보정, 대상 = 거래대금 10억 이상
  범위: 경험분포 × 20일 변동성 (10/25/75/90% 분위수)
학습: 연구 기간 전체(2026-05-26까지, 라벨 겹침 purge) → 예측: 봉인 구간(2026-05-27~)
통과 기준 (README)
  1) 상위10% 5일 초과수익 − 비용(0.25%) > 0, 그리고 무작위·모멘텀보다 큼
  2) 일별 AUC의 부트스트랩(날짜 재표본) 95% 구간이 0.5를 포함하지 않음
  3) 확률 보정: 10개 묶음 평균 |예측−실제| < 2%p
  4) 월별로 무너지지 않음 (월별 상위10% 초과가 과반 월에서 양수)
  5) 범위: 80% 구간 적중 75~85%, 50% 구간 적중 45~55%
결과: reports/06_lockbox.md
"""
from __future__ import annotations

import datetime as dt
import warnings

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression
from sklearn.metrics import roc_auc_score

from common import COST, DATA, ROOT, lockbox_start, research_universe
from dataset import H, RANK_COLS, feature_columns
from features import anomaly_features, cross_section_ranks, flow_features, labels, price_features
from evaluate import top_decile

warnings.filterwarnings("ignore")
PARAMS = dict(objective="binary", learning_rate=0.03, num_leaves=31, min_child_samples=300, subsample=0.8, subsample_freq=1,
              colsample_bytree=0.7, reg_lambda=5.0, n_estimators=2000, verbose=-1, n_jobs=-1)
MIN_VALUE = 1e9
TAUS = (0.1, 0.25, 0.75, 0.9)


def build_all() -> pd.DataFrame:
    """dataset.load()와 같은 처리지만 봉인 구간까지 포함 (이 스크립트에서만)"""
    p = pd.read_parquet(DATA / "prices.parquet")
    flows = pd.read_parquet(DATA / "flows.parquet")
    f = price_features(p).merge(labels(p, H), on=["date", "code"])
    f = f.merge(anomaly_features(p, flows), on=["date", "code"]).merge(flow_features(flows, p), on=["date", "code"], how="left")
    f = f.merge(p[["date", "code", "name", "value"]], on=["date", "code"])
    f = f[research_universe(f)].copy()
    num = f.select_dtypes(include=[np.number]).columns
    f[num] = f[num].replace([np.inf, -np.inf], np.nan)
    f = cross_section_ranks(f, RANK_COLS)
    for h in H:
        f[f"xs_{h}"] = f[f"fwd_{h}"] - f.groupby("date")[f"fwd_{h}"].transform("mean")
    return f


def main() -> None:
    lb = lockbox_start(None)
    all_ = build_all()
    d = all_[all_["value"] >= MIN_VALUE].dropna(subset=["xs_5"]).copy()
    for h in H:  # 대상(10억+) 안 시장 기준선
        d[f"xs_{h}"] = d[f"fwd_{h}"] - d.groupby("date")[f"fwd_{h}"].transform("mean")
    d["y"] = (d["xs_5"] > 0).astype(int)
    cols = feature_columns(d)
    research, box = d[d["date"] < lb], d[d["date"] >= lb].copy()
    dates = sorted(research["date"].unique())
    cut = dates[int(len(dates) * 0.9)]
    fit = research[research["date"].isin([x for x in dates if x < cut][:-6])]
    cal = research[research["date"] >= cut]
    train_end = sorted(research["date"].unique())[-6]  # purge: 마지막 5일 라벨은 봉인 구간으로 넘어감
    fit = fit[fit["date"] <= train_end]
    cal = cal[cal["date"] <= train_end]

    m = lgb.LGBMClassifier(**PARAMS)
    m.fit(fit[cols], fit["y"], eval_set=[(cal[cols], cal["y"])], callbacks=[lgb.early_stopping(100, verbose=False)])
    iso = IsotonicRegression(out_of_bounds="clip").fit(m.predict_proba(cal[cols])[:, 1], cal["y"])
    box["raw"] = m.predict_proba(box[cols])[:, 1]
    box["prob"] = iso.predict(box["raw"])
    rng = np.random.default_rng(0)
    box["random"] = rng.random(len(box))
    box["momentum"] = box["ret_20_rk"].fillna(0.5)

    # 기준 1, 4
    td = {k: top_decile(box, k, "xs_5", step=5) for k in ("raw", "random", "momentum")}
    def bottom(g):
        k = max(1, int(len(g) * 0.1))
        return g.nsmallest(k, "raw")["xs_5"].mean()
    bot = box.groupby("date").apply(bottom, include_groups=False).mean()
    monthly = box.groupby(box["date"].dt.to_period("M")).apply(lambda g: top_decile(g, "raw", "xs_5", step=5)["top_xs"], include_groups=False)
    c1 = td["raw"]["top_xs"] - COST > 0 and td["raw"]["top_xs"] > td["random"]["top_xs"] and td["raw"]["top_xs"] > td["momentum"]["top_xs"]
    c4 = (monthly > 0).mean() > 0.5
    # 기준 2: 날짜 부트스트랩 AUC
    daily = box.groupby("date").apply(lambda g: roc_auc_score(g["y"], g["raw"]) if g["y"].nunique() == 2 else np.nan, include_groups=False).dropna()
    boots = [daily.sample(len(daily), replace=True, random_state=i).mean() for i in range(2000)]
    lo, hi = np.percentile(boots, [2.5, 97.5])
    c2 = lo > 0.5
    # 기준 3: 보정
    b = pd.qcut(box["prob"].rank(method="first"), 10, labels=False)
    calib = box.groupby(b).agg(pred=("prob", "mean"), real=("y", "mean"))
    cal_err = float((calib["pred"] - calib["real"]).abs().mean())
    c3 = cal_err < 0.02
    # 기준 5: 범위 (경험분포 × 변동성) — 분위수는 연구 기간에서만
    r = research.dropna(subset=["fwd_5", "vol20"])
    r = r[r["date"] <= train_end]
    z = (r["fwd_5"] / (r["vol20"] * np.sqrt(5))).replace([np.inf, -np.inf], np.nan).dropna()
    qz = {t: float(np.quantile(z, t)) for t in TAUS}
    rb = box.dropna(subset=["fwd_5", "vol20"])
    s = rb["vol20"] * np.sqrt(5)
    y = rb["fwd_5"]
    cov80 = float(((y >= qz[0.1] * s) & (y <= qz[0.9] * s)).mean())
    cov50 = float(((y >= qz[0.25] * s) & (y <= qz[0.75] * s)).mean())
    c5 = 0.75 <= cov80 <= 0.85 and 0.45 <= cov50 <= 0.55

    ok = lambda c: "✅ 통과" if c else "❌ 미달"
    L = ["# 봉인 구간 최종 평가 (1회)", "", f"- 실행: {dt.datetime.now():%Y-%m-%d %H:%M} · 학습 ~{train_end:%Y-%m-%d} · 봉인 구간 {box['date'].min():%Y-%m-%d}~{box['date'].max():%Y-%m-%d} ({box['date'].nunique()}거래일, {len(box):,}건)",
         f"- 방향 후보: LightGBM 5일 + isotonic 보정 · 대상 거래대금 10억+ · 피처 {len(cols)}개", "- 범위 후보: 경험분포 × 20일 변동성", "",
         "| 기준 | 결과 | 판정 |", "|---|---|---|",
         f"| 1. 상위10% 5일 초과 (비용 후 > 0, 무작위·모멘텀보다 큼) | {td['raw']['top_xs'] * 100:+.2f}% (비용 후 {(td['raw']['top_xs'] - COST) * 100:+.2f}%) · 무작위 {td['random']['top_xs'] * 100:+.2f}% · 모멘텀 {td['momentum']['top_xs'] * 100:+.2f}% | {ok(c1)} |",
         f"| 2. 일별 AUC 95% 구간이 0.5 초과 | {daily.mean():.3f} [{lo:.3f}, {hi:.3f}] | {ok(c2)} |",
         f"| 3. 확률 보정 평균 오차 < 2%p | {cal_err * 100:.2f}%p | {ok(c3)} |",
         f"| 4. 월별 상위10% 초과가 과반 월에서 양수 | {(monthly > 0).sum()}/{len(monthly)}개월 | {ok(c4)} |",
         f"| 5. 범위 적중 (80%: 75~85, 50%: 45~55) | 80% 구간 {cov80 * 100:.1f}% · 50% 구간 {cov50 * 100:.1f}% | {ok(c5)} |",
         "", f"- 참고: 하위10% ('주의') 5일 초과 {bot * 100:+.2f}% · 상위−하위 {(td['raw']['top_xs'] - bot) * 100:+.2f}%p",
         "", "## 월별 상위10% 5일 초과", "", "| 월 | 초과 |", "|---|---:|"]
    L += [f"| {k} | {v * 100:+.2f}% |" for k, v in monthly.items()]
    L += ["", "## 확률 보정 (봉인 구간)", "", "| 묶음 | 예측 | 실제 |", "|---:|---:|---:|"]
    L += [f"| {int(k) + 1} | {v['pred'] * 100:.1f}% | {v['real'] * 100:.1f}% |" for k, v in calib.iterrows()]
    out = ROOT / "reports" / "06_lockbox.md"
    out.write_text("\n".join(L) + "\n", encoding="utf-8")
    print(f"저장: {out}")


if __name__ == "__main__":
    main()
