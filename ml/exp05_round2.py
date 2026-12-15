"""2차 실험 (봉인 구간 열기 전 다듬기) — 모두 워크포워드, 봉인 구간(2026-05-27~) 미사용.

A. 방향 모델 (LightGBM)
   1) 하위 10% '주의' 성과 + 상·하위 차이
   2) 확률 보정: 학습 구간 마지막 10%(purge)로 isotonic 보정 → 검증 구간에 적용 (화면에 보일 % 후보)
   3) 거래대금 10억 이상 종목만 (소형주 착시 확인)
   4) 20거래일 라벨 버전
   5) SHAP(기여도) — 판단을 이끄는 지표, 수상한 지표 지배 여부 점검
B. 범위 예측: LightGBM 분위수 + 보정(CQR) vs 경험분포×변동성
결과: reports/05_round2.md
"""
from __future__ import annotations

import datetime as dt
import warnings

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression

from common import COST, ROOT
from cv import walk_forward
from dataset import feature_columns, load
from evaluate import daily_auc, decile_means, ic, top_decile

warnings.filterwarnings("ignore")
PARAMS = dict(objective="binary", learning_rate=0.03, num_leaves=31, min_child_samples=300, subsample=0.8, subsample_freq=1,
              colsample_bytree=0.7, reg_lambda=5.0, n_estimators=2000, verbose=-1, n_jobs=-1)
TAUS = (0.1, 0.25, 0.75, 0.9)


def inner_split(tr: pd.DataFrame, h: int):
    """학습 구간을 '적합용'과 '마지막 10%(보정·조기종료용)'로, 라벨 겹침(h+1일) 제거"""
    dates = sorted(tr["date"].unique())
    cut = dates[int(len(dates) * 0.9)]
    fit_d = [d for d in dates if d < cut][: -(h + 1)]
    return tr[tr["date"].isin(fit_d)], tr[tr["date"] >= cut]


def run_direction(df: pd.DataFrame, cols: list[str], h: int, tag: str, shap_fold: int | None = None):
    target = f"xs_{h}"
    d = df.dropna(subset=[f"fwd_end_{h}"]).copy()
    d[target] = d[f"fwd_{h}"] - d.groupby("date")[f"fwd_{h}"].transform("mean")
    d["y"] = (d[target] > 0).astype(float).where(d[target].notna())
    preds, shap = [], None
    folds = list(walk_forward(d["date"], horizon=h))
    for k, (tr_d, va_d) in enumerate(folds):
        tr = d[d["date"].isin(tr_d)].dropna(subset=[target])
        va = d[d["date"].isin(va_d)].copy()
        a, b = inner_split(tr, h)
        m = lgb.LGBMClassifier(**PARAMS)
        m.fit(a[cols], a["y"], eval_set=[(b[cols], b["y"])], callbacks=[lgb.early_stopping(100, verbose=False)])
        va["raw"] = m.predict_proba(va[cols])[:, 1]
        iso = IsotonicRegression(out_of_bounds="clip").fit(m.predict_proba(b[cols])[:, 1], b["y"])  # 보정은 학습 구간 안에서만
        va["prob"] = iso.predict(va["raw"])
        va["fold"] = k
        preds.append(va)
        if shap_fold is not None and k == (len(folds) - 1 if shap_fold < 0 else shap_fold):
            smp = va.sample(min(len(va), 30_000), random_state=0)
            contrib = m.booster_.predict(smp[cols], pred_contrib=True)[:, :-1]
            shap = pd.Series(np.abs(contrib).mean(axis=0), index=cols).sort_values(ascending=False)
        print(f"[{tag}] fold {k} {va_d[0]:%Y-%m-%d}~{va_d[-1]:%Y-%m-%d}", flush=True)
    return pd.concat(preds), shap


def bottom_decile(p: pd.DataFrame, score: str, target: str, step: int) -> tuple[float, float]:
    per = decile_means(p, score, target, bottom=True)
    nonover = per.iloc[::step]
    return float(per.mean()), float(nonover.mean() / (nonover.std(ddof=1) / np.sqrt(len(nonover))))


def direction_rows(p: pd.DataFrame, h: int, name: str) -> list[str]:
    target = f"xs_{h}"
    td = top_decile(p, "raw", target, step=h)
    bd, bt = bottom_decile(p, "raw", target, h)
    i, it = ic(p, "raw", target, step=h)
    return [f"| {name} | {daily_auc(p, 'raw', 'y'):.3f} | {i:+.3f} ({it:.1f}) | {td['top_xs'] * 100:+.2f}% ({td['top_t']:.1f}) | "
            f"{(td['top_xs'] - COST) * 100:+.2f}% | {bd * 100:+.2f}% ({bt:.1f}) | {(td['top_xs'] - bd) * 100:+.2f}%p |"]


def calibration_rows(p: pd.DataFrame) -> list[str]:
    p = p.dropna(subset=["y"])
    out = []
    for col, lab in (("raw", "보정 전"), ("prob", "보정 후")):
        b = pd.qcut(p[col].rank(method="first"), 10, labels=False)
        t = p.groupby(b).agg(pred=(col, "mean"), real=("y", "mean"))
        gap = (t["pred"] - t["real"]).abs().mean()
        brier = float(np.mean((p[col] - p["y"]) ** 2))
        out.append(f"| {lab} | {t['pred'].iloc[0] * 100:.1f}% → {t['real'].iloc[0] * 100:.1f}% | {t['pred'].iloc[-1] * 100:.1f}% → {t['real'].iloc[-1] * 100:.1f}% | {gap * 100:.2f}%p | {brier:.4f} |")
    return out


def run_range(df: pd.DataFrame, cols: list[str]):
    """LightGBM 분위수 + CQR 보정 vs 경험분포×변동성 (5일)"""
    d = df.dropna(subset=["fwd_5", "vol20"]).copy()
    res = []
    for k, (tr_d, va_d) in enumerate(walk_forward(d["date"], horizon=5)):
        tr = d[d["date"].isin(tr_d)]
        va = d[d["date"].isin(va_d)].copy()
        a, b = inner_split(tr, 5)
        s_tr = a["vol20"] * np.sqrt(5)
        z = (a["fwd_5"] / s_tr).replace([np.inf, -np.inf], np.nan).dropna()
        qs = {}
        for t in TAUS:
            va[f"B_{t}"] = np.quantile(z, t) * va["vol20"] * np.sqrt(5)
            m = lgb.LGBMRegressor(objective="quantile", alpha=t, learning_rate=0.05, num_leaves=31, min_child_samples=500,
                                  subsample=0.8, subsample_freq=1, colsample_bytree=0.7, n_estimators=600, verbose=-1)
            m.fit(a[cols], a["fwd_5"])
            qs[t] = (m.predict(b[cols]), m.predict(va[cols]))
        for lo, hi, cover in ((0.1, 0.9, 0.8), (0.25, 0.75, 0.5)):
            cal_lo, cal_hi = np.minimum(qs[lo][0], qs[hi][0]), np.maximum(qs[lo][0], qs[hi][0])
            e = np.maximum(cal_lo - b["fwd_5"].to_numpy(), b["fwd_5"].to_numpy() - cal_hi)  # CQR 적합도 점수
            n = len(e)
            qhat = np.quantile(e, min(1.0, cover * (1 + 1 / n)))
            v_lo, v_hi = np.minimum(qs[lo][1], qs[hi][1]), np.maximum(qs[lo][1], qs[hi][1])
            va[f"D_{lo}"], va[f"D_{hi}"] = v_lo, v_hi
            va[f"Dc_{lo}"], va[f"Dc_{hi}"] = v_lo - qhat, v_hi + qhat
        va["fold"] = k
        res.append(va)
        print(f"[범위] fold {k} {va_d[0]:%Y-%m-%d}~{va_d[-1]:%Y-%m-%d}", flush=True)
    p = pd.concat(res)
    y = p["fwd_5"].to_numpy()
    rows = []
    for key, lab in (("B", "경험분포 × 20일 변동성"), ("D", "LightGBM 분위수 (보정 전)"), ("Dc", "LightGBM 분위수 + CQR 보정")):
        c80 = np.mean((y >= p[f"{key}_0.1"]) & (y <= p[f"{key}_0.9"]))
        c50 = np.mean((y >= p[f"{key}_0.25"]) & (y <= p[f"{key}_0.75"]))
        w80 = np.mean(p[f"{key}_0.9"] - p[f"{key}_0.1"])
        w50 = np.mean(p[f"{key}_0.75"] - p[f"{key}_0.25"])
        worst = min(np.mean((g["fwd_5"] >= g[f"{key}_0.1"]) & (g["fwd_5"] <= g[f"{key}_0.9"])) for _, g in p.groupby("fold"))
        rows.append(f"| {lab} | {c80 * 100:.1f}% | {c50 * 100:.1f}% | {w80 * 100:.1f}%p | {w50 * 100:.1f}%p | {worst * 100:.1f}% |")
    return rows


def main() -> None:
    df, lb = load()
    cols = feature_columns(df)
    L = ["# 2차 실험: 방향 모델 다듬기 · 범위 보정", "", f"- 생성: {dt.datetime.now():%Y-%m-%d %H:%M} · 연구 기간 {df['date'].min():%Y-%m-%d}~{df['date'].max():%Y-%m-%d} · 봉인 {lb:%Y-%m-%d}~ 미사용",
         f"- 피처 {len(cols)}개 · 괄호 안은 t값(겹치지 않는 표본) · 비용 {COST * 100:.2f}%", ""]

    p5, shap = run_direction(df, cols, 5, "5일", shap_fold=-1)
    liquid = df[df["value"] >= 1e9]
    p5l, _ = run_direction(liquid, cols, 5, "5일·10억+")
    p20, _ = run_direction(df, cols, 20, "20일")
    L += ["## A. 방향 모델 (LightGBM)", "", "| 구분 | 일별 AUC | IC | 상위10% 초과 | 상위10% 비용 후 | 하위10% 초과 ('주의') | 상위−하위 |", "|---|---:|---:|---:|---:|---:|---:|"]
    L += direction_rows(p5, 5, "5일 · 전체")
    L += direction_rows(p5l, 5, "5일 · 거래대금 10억+")
    L += direction_rows(p20, 20, "20일 · 전체")
    L += ["", "### 확률 보정 (5일 · 전체) — 하위 10% 묶음 / 상위 10% 묶음의 예측 → 실제", "", "| | 하위 묶음 | 상위 묶음 | 평균 오차 | Brier |", "|---|---:|---:|---:|---:|"]
    L += calibration_rows(p5)
    L += ["", "### 판단을 이끄는 지표 (SHAP 평균 기여도, 마지막 검증 구간)", "", "| 순위 | 지표 | 기여도 |", "|---:|---|---:|"]
    for i, (f, v) in enumerate(shap.head(15).items()):
        L.append(f"| {i + 1} | {f} | {v:.4f} |")
    L += ["", "## B. 범위 예측 (5일)", "", "| 모델 | 80% 적중 | 50% 적중 | 80% 폭 | 50% 폭 | 가장 나쁜 기간 80% 적중 |", "|---|---:|---:|---:|---:|---:|"]
    L += run_range(df, cols)
    out = ROOT / "reports" / "05_round2.md"
    out.write_text("\n".join(L) + "\n", encoding="utf-8")
    print(f"저장: {out}")


if __name__ == "__main__":
    main()
