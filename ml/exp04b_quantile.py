"""4b단계: 5거래일 뒤 수익률 범위 예측 (차트 [ML] 부채꼴 후보) — 워크포워드, 봉인 구간 제외.

목표 수익률: t+1 시가 매수 → t+5 종가 (fwd_5, 시장 조정 없음 — 차트에 그대로 그릴 값)
분위수 10/25/50/75/90% 를 예측해 80%·50% 구간을 만든다.

비교 모델 (같은 표본):
  A 정규분포 × 과거 20일 변동성 (가장 단순)
  B 경험분포 × 과거 20일 변동성 (학습 구간의 표준화 수익률 분위수)
  C GARCH(1,1) 변동성 × 경험분포 (종목별 — 계산량 때문에 유동성 상위 표본 종목만)
  D LightGBM 분위수 회귀 (전체 피처)
평가: 구간 적중률(80%→0.80, 50%→0.50에 가까울수록 좋음), 평균 폭(좁을수록 유용), 분위수 손실(pinball, 낮을수록 좋음).
결과: reports/04b_quantile.md
"""
from __future__ import annotations

import datetime as dt
import warnings

import lightgbm as lgb
import numpy as np
import pandas as pd
from arch import arch_model
from scipy.stats import norm

from common import DATA, ROOT
from cv import walk_forward
from dataset import feature_columns, load

H = 5
TAUS = (0.1, 0.25, 0.5, 0.75, 0.9)
GARCH_CODES = 300  # GARCH 비교용 표본 종목 수 (연구 기간 평균 거래대금 상위)
warnings.filterwarnings("ignore")


def pinball(y: np.ndarray, q: np.ndarray, tau: float) -> float:
    d = y - q
    return float(np.mean(np.maximum(tau * d, (tau - 1) * d)))


def evaluate(df: pd.DataFrame, prefix: str) -> dict:
    y = df["fwd_5"].to_numpy()
    q = {t: df[f"{prefix}_{t}"].to_numpy() for t in TAUS}
    return {
        "cov80": float(np.mean((y >= q[0.1]) & (y <= q[0.9]))),
        "cov50": float(np.mean((y >= q[0.25]) & (y <= q[0.75]))),
        "w80": float(np.mean(q[0.9] - q[0.1])),
        "loss": float(np.mean([pinball(y, q[t], t) for t in TAUS])),
    }


def garch_sigma(ret: pd.Series, train_mask: pd.Series) -> pd.Series:
    """학습 구간 수익률로 GARCH(1,1) 적합 → 전 구간 조건부 분산을 시점별로(그날까지 수익률만 써서) 재귀 계산"""
    r = ret.fillna(0).to_numpy() * 100
    tr = r[train_mask.to_numpy()]
    if len(tr) < 250:
        return pd.Series(np.nan, index=ret.index)
    res = arch_model(tr, mean="Zero", vol="GARCH", p=1, q=1, rescale=False).fit(disp="off")
    w, a, b = res.params["omega"], res.params["alpha[1]"], res.params["beta[1]"]
    var = np.empty(len(r))
    var[0] = np.var(tr)
    for i in range(1, len(r)):
        var[i] = w + a * r[i - 1] ** 2 + b * var[i - 1]
    # t일 변동성 예측에는 t일 수익률까지 반영 (장 마감 후 신호) → 하루 앞당긴 분산
    nxt = w + a * r ** 2 + b * var
    return pd.Series(np.sqrt(nxt) / 100, index=ret.index)


def main() -> None:
    df, lb = load()
    df = df.dropna(subset=["fwd_5", "vol20"]).copy()
    cols = feature_columns(df)
    prices = pd.read_parquet(DATA / "prices.parquet", columns=["date", "code", "ret"])
    prices = prices[prices["date"] < lb]
    liquid = df.groupby("code")["value"].mean().nlargest(GARCH_CODES).index
    folds = list(walk_forward(df["date"], horizon=H))
    preds = []
    for k, (tr_d, va_d) in enumerate(folds):
        tr = df[df["date"].isin(tr_d)]
        va = df[df["date"].isin(va_d)].copy()
        s_tr = tr["vol20"] * np.sqrt(H)
        z_tr = (tr["fwd_5"] / s_tr).replace([np.inf, -np.inf], np.nan).dropna()
        s_va = va["vol20"] * np.sqrt(H)
        for t in TAUS:
            va[f"A_{t}"] = norm.ppf(t) * s_va                       # A 정규 × 변동성
            va[f"B_{t}"] = np.quantile(z_tr, t) * s_va              # B 경험분포 × 변동성
        # D LightGBM 분위수 회귀 (조기 종료는 학습 구간 끝 10%로만)
        dates = sorted(tr["date"].unique()); cut = dates[int(len(dates) * 0.9)]
        a_ = tr[tr["date"].isin([d for d in dates if d < cut][: -(H + 1)])]; b_ = tr[tr["date"] >= cut]
        for t in TAUS:
            m = lgb.LGBMRegressor(objective="quantile", alpha=t, learning_rate=0.05, num_leaves=31, min_child_samples=500,
                                  subsample=0.8, subsample_freq=1, colsample_bytree=0.7, n_estimators=1000, verbose=-1)
            m.fit(a_[cols], a_["fwd_5"], eval_set=[(b_[cols], b_["fwd_5"])], callbacks=[lgb.early_stopping(50, verbose=False)])
            va[f"D_{t}"] = m.predict(va[cols])
        # 분위수 교차 방지 (낮은 분위수가 높은 분위수보다 크지 않게 정렬)
        va[[f"D_{t}" for t in TAUS]] = np.sort(va[[f"D_{t}" for t in TAUS]].to_numpy(), axis=1)
        # C GARCH — 표본 종목만
        va["C_sigma"] = np.nan
        tr_end = max(tr_d)
        for code in liquid:
            pr = prices[prices["code"] == code].sort_values("date")
            if pr.empty:
                continue
            sig = garch_sigma(pr["ret"], pr["date"] <= tr_end)
            m_ = va["code"] == code
            va.loc[m_, "C_sigma"] = va.loc[m_, "date"].map(dict(zip(pr["date"], sig)))
        zc = (tr["fwd_5"] / s_tr).replace([np.inf, -np.inf], np.nan).dropna()
        for t in TAUS:
            va[f"C_{t}"] = np.quantile(zc, t) * va["C_sigma"] * np.sqrt(H)
        preds.append(va)
        print(f"fold {k}: 검증 {va_d[0]:%Y-%m-%d}~{va_d[-1]:%Y-%m-%d}", flush=True)
    p = pd.concat(preds)

    names = {"A": "A 정규분포 × 20일 변동성", "B": "B 경험분포 × 20일 변동성", "C": "C GARCH(1,1) × 경험분포", "D": "D LightGBM 분위수 회귀"}
    lines = ["# 4b단계: 5거래일 뒤 수익률 범위 예측 (차트 부채꼴 후보)", "",
             f"- 생성: {dt.datetime.now():%Y-%m-%d %H:%M} · 검증 {p['date'].min():%Y-%m-%d}~{p['date'].max():%Y-%m-%d} (봉인 {lb:%Y-%m-%d}~ 미사용)",
             "- 목표: t+1 시가 → t+5 종가 수익률. 80% 구간 = 10~90% 분위수, 50% 구간 = 25~75%",
             "- 좋은 모델: 적중률이 목표(80%/50%)에 가깝고, 그 상태에서 폭이 좁고, 분위수 손실이 낮음", "",
             f"## 전체 종목 (A·B·D)", "", "| 모델 | 80% 구간 적중 | 50% 구간 적중 | 80% 평균 폭 | 분위수 손실 |", "|---|---:|---:|---:|---:|"]
    for k in ("A", "B", "D"):
        e = evaluate(p, k)
        lines.append(f"| {names[k]} | {e['cov80'] * 100:.1f}% | {e['cov50'] * 100:.1f}% | {e['w80'] * 100:.1f}%p | {e['loss'] * 1e4:.1f} |")
    g = p.dropna(subset=["C_sigma"])
    lines += ["", f"## 유동성 상위 {GARCH_CODES}종목 (A·B·C·D 같은 표본, {len(g):,}건)", "", "| 모델 | 80% 구간 적중 | 50% 구간 적중 | 80% 평균 폭 | 분위수 손실 |", "|---|---:|---:|---:|---:|"]
    for k in ("A", "B", "C", "D"):
        e = evaluate(g, k)
        lines.append(f"| {names[k]} | {e['cov80'] * 100:.1f}% | {e['cov50'] * 100:.1f}% | {e['w80'] * 100:.1f}%p | {e['loss'] * 1e4:.1f} |")
    lines += ["", "## 기간별 80% 구간 적중 (D LightGBM / B 경험분포)", "", "| fold | 검증 기간 | D | B |", "|---|---|---:|---:|"]
    for k, gg in p.groupby(p["date"].map({d: i for i, (_, vd) in enumerate(folds) for d in vd})):
        lines.append(f"| {k} | {gg['date'].min():%Y-%m-%d}~{gg['date'].max():%Y-%m-%d} | {evaluate(gg, 'D')['cov80'] * 100:.1f}% | {evaluate(gg, 'B')['cov80'] * 100:.1f}% |")
    lines += ["", "(분위수 손실 단위: ×10⁻⁴. 적중률이 목표보다 낮으면 범위를 너무 좁게 = 과신, 높으면 너무 넓게 = 쓸모 적음)"]
    out = ROOT / "reports" / "04b_quantile.md"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"저장: {out}")


if __name__ == "__main__":
    main()
