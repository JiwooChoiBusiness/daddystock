"""10차: 봉 꼬리(윗꼬리·아랫꼬리) 피처를 ML1에 더하면 나아지는가.

설계(실행 전 고정): ML1과 같은 대상·정답·설정(LightGBM PARAMS). 워크포워드 3개월 구간마다
  기본(43개) vs 기본 + 꼬리 피처(오늘 윗꼬리·아랫꼬리 %, 최근 5일 평균, 그날 순위)를 같은 분할로 학습해
  표본 외 일별 AUC·상위10% 5일 초과수익을 비교. 봉인 구간은 쓰지 않음(연구 기간만).
판단: 구간 대부분에서 AUC가 오르고 평균 차이가 구간별 흔들림보다 커야 '채택 후보'(다음 재학습 때 반영).
결과: reports/10_wicks.md
"""
from __future__ import annotations

import datetime as dt
import warnings

import lightgbm as lgb
import numpy as np
import pandas as pd

from common import DATA, ROOT, lockbox_start
from cv import walk_forward
from dataset import feature_columns
from evaluate import daily_auc, top_decile
from exp06_lockbox import MIN_VALUE, PARAMS, build_all

warnings.filterwarnings("ignore")


def log(m: str) -> None:
    print(f"[{dt.datetime.now():%H:%M:%S}] {m}", flush=True)


def wick_features(p: pd.DataFrame) -> pd.DataFrame:
    p = p.sort_values(["code", "date"]).reset_index(drop=True)
    g = p.groupby("code", sort=False)
    prev = g["adj_close"].shift(1)
    top = p[["adj_open", "adj_close"]].max(axis=1)
    bot = p[["adj_open", "adj_close"]].min(axis=1)
    out = p[["date", "code"]].copy()
    out["upper_wick"] = ((p["adj_high"] - top) / prev).clip(0, 0.3)
    out["lower_wick"] = ((bot - p["adj_low"]) / prev).clip(0, 0.3)
    for c in ("upper_wick", "lower_wick"):
        out[f"{c}_5"] = out.groupby(p["code"], sort=False)[c].transform(lambda s: s.rolling(5, min_periods=5).mean())
    return out


def main() -> None:
    log("데이터")
    all_ = build_all()
    d = all_[all_["value"] >= MIN_VALUE].copy()
    del all_
    d["xs_5"] = d["fwd_5"] - d.groupby("date")["fwd_5"].transform("mean")
    d["y"] = (d["xs_5"] > 0).astype(float).where(d["xs_5"].notna())
    base_cols = feature_columns(d)
    w = wick_features(pd.read_parquet(DATA / "prices.parquet", columns=["date", "code", "adj_open", "adj_high", "adj_low", "adj_close"]))
    d = d.merge(w, on=["date", "code"], how="left")
    for c in ("upper_wick", "lower_wick"):
        d[f"{c}_rk"] = d.groupby("date")[c].rank(pct=True)
    wick_cols = ["upper_wick", "lower_wick", "upper_wick_5", "lower_wick_5", "upper_wick_rk", "lower_wick_rk"]
    d = d[d["fwd_end_5"] < lockbox_start(None)]  # 정답까지 연구 기간 안에 있는 행

    rows = []
    for k, (tr, va) in enumerate(walk_forward(d["date"], horizon=5, val_months=3, min_train_months=12)):
        trd = d[d["date"].isin(tr)].dropna(subset=["y"])
        tdates = sorted(trd["date"].unique())
        cut = tdates[int(len(tdates) * 0.9)]
        fit = trd[trd["date"] < tdates[max(0, tdates.index(cut) - 6)]]
        es = trd[trd["date"] >= cut]
        vd = d[d["date"].isin(va)].copy()
        res = {}
        for name, cols in (("base", base_cols), ("wick", base_cols + wick_cols)):
            m = lgb.LGBMClassifier(**PARAMS)
            m.fit(fit[cols], fit["y"], eval_set=[(es[cols], es["y"])], callbacks=[lgb.early_stopping(100, verbose=False)])
            vd[name] = m.predict_proba(vd[cols])[:, 1]
            res[name] = (daily_auc(vd, name, "y"), top_decile(vd, name, "xs_5")["top_xs"])
            if name == "wick":
                imp = dict(zip(cols, m.booster_.feature_importance("gain")))
                res["wick_gain_share"] = sum(imp[c] for c in wick_cols) / sum(imp.values())
        rows.append((pd.Timestamp(va[0]), pd.Timestamp(va[-1]), *res["base"], *res["wick"], res["wick_gain_share"]))
        log(f"구간 {k + 1} {pd.Timestamp(va[0]):%Y-%m}: AUC {res['base'][0]:.4f} → {res['wick'][0]:.4f}, 상위 {res['base'][1]:+.2%} → {res['wick'][1]:+.2%}")
    t = pd.DataFrame(rows, columns=["start", "end", "auc0", "top0", "auc1", "top1", "share"])
    dauc = t["auc1"] - t["auc0"]
    dtop = t["top1"] - t["top0"]
    verdict = "채택 후보" if (dauc > 0).mean() >= 0.7 and dauc.mean() > dauc.std() / np.sqrt(len(t)) * 2 else "효과 뚜렷하지 않음"
    L = ["# 10차: 봉 꼬리 피처 (윗꼬리·아랫꼬리)", "",
         f"- 실행: {dt.datetime.now():%Y-%m-%d %H:%M} · 워크포워드 {len(t)}구간(연구 기간, 봉인 구간 제외) · 추가 피처: {', '.join(wick_cols)}", "",
         "| 검증 구간 | AUC 기본 → 꼬리 추가 | 상위10% 5일 초과 기본 → 꼬리 추가 | 꼬리 피처 중요도 비중 |", "|---|---|---|---:|"]
    for r in t.itertuples():
        L.append(f"| {r.start:%Y-%m-%d}~{r.end:%Y-%m-%d} | {r.auc0:.4f} → {r.auc1:.4f} ({r.auc1 - r.auc0:+.4f}) | {r.top0:+.2%} → {r.top1:+.2%} | {r.share:.1%} |")
    L += ["", f"- 평균 AUC 차이 {dauc.mean():+.4f} (구간 {int((dauc > 0).sum())}/{len(t)}개에서 상승), 평균 상위10% 차이 {dtop.mean():+.2%}p",
          f"- 판정: **{verdict}**"]
    (ROOT / "reports" / "10_wicks.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    log(f"판정: {verdict} · AUC 차이 {dauc.mean():+.4f}, 상위 차이 {dtop.mean():+.2%}")


if __name__ == "__main__":
    main()
