"""4단계: 5거래일 뒤 시장 대비 초과수익 > 0 확률 — LightGBM vs 기준 모델 (워크포워드, 봉인 구간 제외).

자동 점검 (보고서 맨 위):
- 카나리아: 미래 수익률을 섞은 가짜 피처를 넣으면 AUC가 크게 치솟아야 함 (파이프라인이 누수에 반응하는지)
- 라벨 섞기: 라벨을 날짜 안에서 섞으면 AUC ≈ 0.5
조기 종료(early stopping)는 학습 구간 마지막 10%(purge 포함)로만 — 검증 구간을 보지 않는다.
"""
from __future__ import annotations

import datetime as dt
import os
import sys

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from common import COST, ROOT
from cv import walk_forward
from dataset import feature_columns, load
from evaluate import calibration, daily_auc, ic, top_decile

H = 5
MIN_TRAIN = int(os.environ.get("ML_MIN_TRAIN_MONTHS", "12"))  # 시험 실행용 변경만 허용 — 본 실험은 12
VAL_MONTHS = int(os.environ.get("ML_VAL_MONTHS", "3"))
TARGET, Y = f"xs_{H}", "y"
LGB_PARAMS = dict(objective="binary", learning_rate=0.03, num_leaves=31, min_child_samples=300, subsample=0.8, subsample_freq=1,
                  colsample_bytree=0.7, reg_lambda=5.0, n_estimators=2000, verbose=-1, n_jobs=-1)


def fit_lgb(tr: pd.DataFrame, cols: list[str]):
    dates = sorted(tr["date"].unique())
    cut = dates[int(len(dates) * 0.9)]
    fit_d = [d for d in dates if d < cut][: -(H + 1)]  # 조기 종료 구간과 라벨 겹침 제거
    a, b = tr[tr["date"].isin(fit_d)], tr[tr["date"] >= cut]
    m = lgb.LGBMClassifier(**LGB_PARAMS)
    m.fit(a[cols], a[Y], eval_set=[(b[cols], b[Y])], callbacks=[lgb.early_stopping(100, verbose=False)])
    return m


def run(df: pd.DataFrame, cols: list[str], tag: str, models=("random", "momentum", "reversal", "logit", "lgb")) -> pd.DataFrame:
    preds = []
    for k, (tr_d, va_d) in enumerate(walk_forward(df["date"], horizon=H, val_months=VAL_MONTHS, min_train_months=MIN_TRAIN)):
        tr = df[df["date"].isin(tr_d)].dropna(subset=[TARGET])
        va = df[df["date"].isin(va_d)].copy()
        rng = np.random.default_rng(k)
        if "random" in models:
            va["random"] = rng.random(len(va))
        if "momentum" in models:
            va["momentum"] = va["ret_20_rk"].fillna(0.5)  # 이력 부족 종목은 중립
        if "reversal" in models:
            va["reversal"] = -va["ret_5_rk"].fillna(0.5)
        if "logit" in models:
            lr = make_pipeline(SimpleImputer(strategy="median"), StandardScaler(), LogisticRegression(max_iter=300, C=0.1))
            lr.fit(tr[cols], tr[Y])  # 결측 대체·표준화는 학습 구간에서만 적합
            va["logit"] = lr.predict_proba(va[cols])[:, 1]
        if "lgb" in models:
            m = fit_lgb(tr, cols)
            va["lgb"] = m.predict_proba(va[cols])[:, 1]
        va["fold"] = k
        preds.append(va)
        print(f"[{tag}] fold {k}: 학습 {tr_d[0]:%Y-%m}~{tr_d[-1]:%Y-%m} → 검증 {va_d[0]:%Y-%m-%d}~{va_d[-1]:%Y-%m-%d}", flush=True)
    return pd.concat(preds)


def main() -> None:
    df, lb = load()
    df = df.dropna(subset=[f"fwd_end_{H}"]).copy()
    df[Y] = (df[TARGET] > 0).astype(float).where(df[TARGET].notna())
    cols = feature_columns(df)
    lines = [f"# 4단계: 5거래일 초과수익 확률 모델", "", f"- 생성: {dt.datetime.now():%Y-%m-%d %H:%M} · 연구 기간 {df['date'].min():%Y-%m-%d}~{df['date'].max():%Y-%m-%d} (봉인 {lb:%Y-%m-%d}~ 미사용)",
             f"- 피처 {len(cols)}개: {', '.join(cols)}", f"- 라벨: t+1 시가 매수 → t+{H} 종가, 같은 날 대상 평균 대비 초과수익 > 0", ""]

    # 자동 점검
    canary = df.copy()
    canary["canary"] = canary[TARGET] + np.random.default_rng(0).normal(0, canary[TARGET].std() * 0.5, len(canary))
    pc = run(canary, cols + ["canary"], "카나리아", models=("lgb",))
    shuf = df.copy()
    shuf[Y] = df.dropna(subset=[Y]).groupby("date")[Y].transform(lambda s: s.sample(frac=1, random_state=0).to_numpy())
    ps = run(shuf, cols, "라벨섞기", models=("lgb",))
    a_c, a_s = daily_auc(pc, "lgb", Y), daily_auc(ps, "lgb", Y)
    ok = a_c > 0.65 and abs(a_s - 0.5) < 0.02
    lines += ["## 자동 점검", "", f"- 카나리아(미래 정보 주입) AUC: **{a_c:.3f}** (0.65 이상이어야 정상 — 파이프라인이 누수에 반응)",
              f"- 라벨 섞기 AUC: **{a_s:.3f}** (0.5±0.02 이어야 정상)", f"- 판정: {'통과' if ok else '**실패 — 결과 신뢰 불가**'}", ""]

    p = run(df, cols, "본실험")
    lines += ["## 모델 비교 (검증 구간 전체)", "", "| 모델 | 일별 AUC | IC | IC t | 상위10% 5일 초과 | 비용 차감 | t | 상위10% 이긴 날 |", "|---|---:|---:|---:|---:|---:|---:|---:|"]
    for m in ("random", "momentum", "reversal", "logit", "lgb"):
        a = daily_auc(p, m, Y); i, it = ic(p, m, TARGET); td = top_decile(p, m, TARGET)
        lines.append(f"| {m} | {a:.3f} | {i:+.3f} | {it:.1f} | {td['top_xs'] * 100:+.2f}% | {td['top_xs_net'] * 100:+.2f}% | {td['top_t']:.1f} | {td['top_hit'] * 100:.0f}% |")
    lines += ["", f"(비용 차감 = 초과수익 − 왕복 {COST * 100:.2f}%. t는 라벨이 겹치지 않게 {H}일 간격 표본)", "", "## 기간별 (LightGBM)", "", "| fold | 검증 기간 | AUC | 상위10% 초과 |", "|---|---|---:|---:|"]
    for k, g in p.groupby("fold"):
        lines.append(f"| {k} | {g['date'].min():%Y-%m-%d}~{g['date'].max():%Y-%m-%d} | {daily_auc(g, 'lgb', Y):.3f} | {top_decile(g, 'lgb', TARGET)['top_xs'] * 100:+.2f}% |")
    cal = calibration(p.dropna(subset=[Y]), "lgb", Y)
    lines += ["", "## 확률 보정 (LightGBM)", "", "| 구간 | 예측 확률 | 실제 비율 | 건수 |", "|---:|---:|---:|---:|"]
    for k, r in cal.iterrows():
        lines.append(f"| {int(k) + 1} | {r['예측'] * 100:.1f}% | {r['실제'] * 100:.1f}% | {int(r['건수']):,} |")
    out = ROOT / "reports" / "04_model.md"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"저장: {out}")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
