"""8차 실험: 확률 보정 — 화면에 '5일 뒤 오를 확률'(크게)과 '시장보다 나을 확률'(작게)을 띄워도 되는가.

설계 (실행 전 고정):
  점수: ML1(LightGBM, 운영 설정)의 그날 단면 백분위 (0~1) — 점수 수준이 모델마다 달라도 순위는 안정적
  정답: 오름 = t+1 시가 → t+5 종가 > 0 / 시장보다 나음 = 그날 대상(10억+) 평균 대비 초과 > 0
  방법: 워크포워드(3개월 구간)로 각 구간의 표본 외 점수를 만들고, 구간 k의 확률은 '직전 2개 구간'의 표본 외 점수로만
        적합한 isotonic 보정표로 계산 → 구간 k 실제와 비교 (보정표가 미래를 보지 않음)
  통과 기준: 10개 묶음 평균 |예측−실제| < 3%p (전체 기간), Brier 점수가 '직전 구간 기본 비율' 기준선보다 낮음.
             월별 오차는 함께 보고 (오를 확률은 그달 장 분위기에 크게 흔들리는 게 정상 — 화면 오차 문구에 사용)
  크기: '오르면 보통 +x%' = z(=5일 수익률 / (20일 변동성·√5))의 양수 쪽 중앙값 × 변동성·√5 (내리면 음수 쪽),
        학습 구간 값으로 계산해 표본 외 실제 중앙값과 비교
산출: reports/08_calib_purged.md, data/calib_purged.json (가장 최근 2개 구간 표본 외 점수로 적합한 보정표·크기 상수)
"""
from __future__ import annotations

import datetime as dt
import json
import warnings

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression

from common import DATA, ROOT
from cv import calibration_window, walk_forward
from evaluate import daily_auc, decile_means
from dataset import feature_columns
from exp06_lockbox import MIN_VALUE, PARAMS, build_all

warnings.filterwarnings("ignore")
GRID = np.round(np.linspace(0, 1, 21), 2)  # 운영 보정표 칸 (백분위 0, 0.05, …, 1)
BINS = 10


def log(msg: str) -> None:
    print(f"[{dt.datetime.now():%H:%M:%S}] {msg}", flush=True)


def calib_error(p: np.ndarray, y: np.ndarray, bins: int = BINS) -> float:
    """예측 확률 10개 묶음(분위)마다 |평균 예측 − 실제 비율|의 평균 (%p 단위 아님, 비율)"""
    q = pd.qcut(pd.Series(p), bins, labels=False, duplicates="drop")
    g = pd.DataFrame({"p": p, "y": y, "q": q}).groupby("q").agg(p=("p", "mean"), y=("y", "mean"))
    return float((g["p"] - g["y"]).abs().mean())


def main() -> None:
    log("데이터 읽는 중")
    all_ = build_all()
    d = all_[all_["value"] >= MIN_VALUE].dropna(subset=["fwd_end_5"]).copy()
    del all_
    d["xs_5"] = d["fwd_5"] - d.groupby("date")["fwd_5"].transform("mean")
    d["y"] = (d["xs_5"] > 0).astype(int)  # 학습 정답 (ML1과 같음)
    cols = feature_columns(d)  # 입력 열은 정답 파생 열(up·z)을 만들기 전에 고정 — 섞이면 미래 정보 누수
    d["up"] = (d["fwd_5"] > 0).astype(int)
    d["med"] = (d["fwd_5"] > d.groupby("date")["fwd_5"].transform("median")).astype(int)  # 그날 중간 종목보다 나음 (기준 50%)
    d["z"] = (d["fwd_5"] / (d["vol20"] * np.sqrt(5))).replace([np.inf, -np.inf], np.nan)
    assert not {"up", "z"} & set(cols)

    folds = list(walk_forward(d["date"], horizon=5, val_months=3, min_train_months=12))
    log(f"구간 {len(folds)}개")
    oof = []
    for k, (tr, va) in enumerate(folds):
        trd = d[d["date"].isin(tr) & d["fwd_5"].notna() & (d["fwd_end_5"] < va[0])]
        tdates = sorted(trd["date"].unique())
        cut = tdates[int(len(tdates) * 0.9)]
        fit, es = trd[trd["date"] < tdates[max(0, tdates.index(cut) - 6)]], trd[trd["date"] >= cut]
        m = lgb.LGBMClassifier(**PARAMS)
        m.fit(fit[cols], fit["y"], eval_set=[(es[cols], es["y"])], callbacks=[lgb.early_stopping(100, verbose=False)])
        vd = d[d["date"].isin(va)][["date", "code", "y", "up", "med", "z", "fwd_5", "fwd_end_5", "xs_5", "vol20"]].copy()
        vd["score"] = m.predict_proba(d.loc[vd.index, cols])[:, 1]
        vd["pct"] = vd.groupby("date")["score"].rank(pct=True)
        rank = vd.groupby("date")["score"].rank(ascending=False, method="first")
        size = vd.groupby("date")["score"].transform("size")
        vd["top"], vd["bottom"] = rank <= size // 10, rank > size - size // 10
        vd["fold"] = k
        # 크기 상수: 이 구간 학습 데이터의 z 양수·음수 쪽 중앙값
        zt = trd["z"].dropna()
        vd["zpos"], vd["zneg"] = float(zt[zt > 0].median()), float(zt[zt < 0].median())
        oof.append(vd)
        log(f"구간 {k + 1}/{len(folds)} {pd.Timestamp(va[0]):%Y-%m-%d}~{pd.Timestamp(va[-1]):%Y-%m-%d} · 나무 {m.best_iteration_}")
    ranked = pd.concat(oof, ignore_index=True)
    o = ranked.dropna(subset=["fwd_5"]).copy()

    # 순차 보정: 구간 k는 직전 2개 구간으로만 적합
    for tgt in ("up", "y", "med"):
        o[f"p_{tgt}"] = np.nan
        o[f"base_{tgt}"] = np.nan
    removed = 0
    for k in range(2, len(folds)):
        prev = calibration_window(o, k)
        removed += int(o["fold"].isin([k - 2, k - 1]).sum()) - len(prev)
        cur = o["fold"] == k
        for tgt in ("up", "y", "med"):
            iso = IsotonicRegression(out_of_bounds="clip", y_min=0.01, y_max=0.99).fit(prev["pct"], prev[tgt])
            # 앱과 같은 21칸 반올림 표와 선형 보간으로 검증
            o.loc[cur, f"p_{tgt}"] = np.interp(o.loc[cur, "pct"], GRID, np.round(iso.predict(GRID), 4))
            o.loc[cur, f"base_{tgt}"] = prev[tgt].mean()
    ev = o.dropna(subset=["p_up"]).copy()
    ev["month"] = ev["date"].dt.strftime("%Y-%m")

    res = {}
    for tgt, name in (("up", "오를 확률"), ("y", "시장보다 나을 확률"), ("med", "중간 종목보다 나을 확률")):
        p, y = ev[f"p_{tgt}"].to_numpy(), ev[tgt].to_numpy()
        brier = float(np.mean((p - y) ** 2))
        brier0 = float(np.mean((ev[f"base_{tgt}"].to_numpy() - y) ** 2))
        ce = calib_error(p, y)
        monthly = ev.groupby("month").apply(lambda g: pd.Series({"pred": g[f"p_{tgt}"].mean(), "act": g[tgt].mean(), "ce": calib_error(g[f"p_{tgt}"].to_numpy(), g[tgt].to_numpy())}), include_groups=False)
        spread = np.quantile(p, [0.1, 0.5, 0.9])
        top = ev[ev["top"]]
        bot = ev[ev["bottom"]]
        res[tgt] = dict(name=name, ce=ce, brier=brier, brier0=brier0, monthly=monthly, spread=spread,
                        top=(top[f"p_{tgt}"].mean(), top[tgt].mean()), bot=(bot[f"p_{tgt}"].mean(), bot[tgt].mean()),
                        passed=ce < 0.03 and brier < brier0)
        log(f"{name}: 묶음 오차 {ce:.2%} · Brier {brier:.4f} (기준 {brier0:.4f}) · 범위 {spread[0]:.0%}~{spread[2]:.0%}")

    # 크기: 오른 경우 실제 수익률 중앙값 vs 예측(zpos·변동성·√5)
    up_ = ev[ev["fwd_5"] > 0]
    dn_ = ev[ev["fwd_5"] < 0]
    pred_up = (up_["zpos"] * up_["vol20"] * np.sqrt(5)).median()
    pred_dn = (dn_["zneg"] * dn_["vol20"] * np.sqrt(5)).median()
    act_up, act_dn = up_["fwd_5"].median(), dn_["fwd_5"].median()
    log(f"크기: 오르면 예측 {pred_up:+.2%} 실제 {act_up:+.2%} · 내리면 예측 {pred_dn:+.2%} 실제 {act_dn:+.2%}")

    # 운영용 보정표: 가장 최근 2개 구간 표본 외 점수로 적합
    last = o[o["fold"].isin([len(folds) - 2, len(folds) - 1])]
    calib = {"fitFrom": f"{last['date'].min():%Y-%m-%d}", "fitTo": f"{last['date'].max():%Y-%m-%d}",
             "labelsThrough": f"{last['fwd_end_5'].max():%Y-%m-%d}", "grid": GRID.tolist()}
    for tgt, key in (("up", "up"), ("y", "beat"), ("med", "med")):
        iso = IsotonicRegression(out_of_bounds="clip", y_min=0.01, y_max=0.99).fit(last["pct"], last[tgt])
        calib[key] = [round(float(v), 4) for v in iso.predict(GRID)]
    zall = d["z"].dropna()
    calib["zpos"], calib["zneg"] = round(float(zall[zall > 0].median()), 4), round(float(zall[zall < 0].median()), 4)
    calib["check"] = {k: {"calibErr": round(v["ce"], 4), "brier": round(v["brier"], 5), "brierBase": round(v["brier0"], 5), "passed": bool(v["passed"]),
                          "recentMonthlyErr": round(float(v["monthly"]["ce"].tail(3).mean()), 4)} for k, v in (("up", res["up"]), ("beat", res["y"]), ("med", res["med"]))}
    (DATA / "calib_purged.json").write_text(json.dumps(calib, ensure_ascii=False, indent=1), encoding="utf-8")

    scored = ranked[ranked["fold"] >= 2]
    top_xs = decile_means(scored, "score", "xs_5").mean()
    bottom_xs = decile_means(scored, "score", "xs_5", bottom=True).mean()
    L = ["# ML1 순위와 확률 보정 재검증", "",
         f"- 실행: {dt.datetime.now():%Y-%m-%d %H:%M} · 워크포워드 {len(folds)}구간 · 표본 외 평가 {ev['date'].min():%Y-%m-%d}~{ev['date'].max():%Y-%m-%d} ({ev['date'].nunique()}거래일, {len(ev):,}건)",
         f"- 보정 구간에서 평가 시작일까지 결과가 넘어가는 {removed:,}건 제외. 직전 두 구간의 확정 결과로 21칸 보정표를 만들고 선형 보간.",
         f"- 일별 AUC {daily_auc(ev, 'score', 'y'):.4f} · 비용 전 대상 평균 대비 5일 초과수익 상위 {top_xs:+.2%}, 하위 {bottom_xs:+.2%}",
         f"- 예측일 명단을 먼저 고정. 수익률을 계산할 수 없는 {len(scored) - len(ev):,}건은 채점에서 제외. 기존 연구 자료를 다시 평가한 결과로 실전 성적과 구분.",
         "- 통과 조건은 10묶음 평균 절대오차 3%p 미만, Brier 점수는 직전 두 구간 기본 비율보다 낮음.", "",
         "| 확률 | 묶음 오차 | Brier (기준선) | 보통 범위 (10~90%) | 상위10% 종목 예측→실제 | 하위10% 예측→실제 | 판정 |", "|---|---:|---|---|---|---|---|"]
    for tgt in ("up", "y", "med"):
        r = res[tgt]
        L.append(f"| {r['name']} | {r['ce']:.1%}p | {r['brier']:.4f} ({r['brier0']:.4f}) | {r['spread'][0]:.0%} ~ {r['spread'][2]:.0%} | {r['top'][0]:.0%} → {r['top'][1]:.0%} | {r['bot'][0]:.0%} → {r['bot'][1]:.0%} | {'✅' if r['passed'] else '❌'} |")
    L += ["", "## 월별 (평균 예측 → 실제, 묶음 오차)", "", "| 월 | 오를 확률 예측 → 실제 | 오차 | 시장보다 나을 확률 예측 → 실제 | 오차 |", "|---|---|---:|---|---:|"]
    mu, my = res["up"]["monthly"], res["y"]["monthly"]
    for mth in mu.index:
        L.append(f"| {mth} | {mu.loc[mth, 'pred']:.0%} → {mu.loc[mth, 'act']:.0%} | {mu.loc[mth, 'ce']:.1%}p | {my.loc[mth, 'pred']:.0%} → {my.loc[mth, 'act']:.0%} | {my.loc[mth, 'ce']:.1%}p |")
    L += ["", "## 크기 (오르면·내리면 보통)", "",
          f"- 오른 경우: 예측 중앙값 {pred_up:+.2%} · 실제 중앙값 {act_up:+.2%}",
          f"- 내린 경우: 예측 중앙값 {pred_dn:+.2%} · 실제 중앙값 {act_dn:+.2%}",
          f"- 운영 상수: z 양수 쪽 중앙값 {calib['zpos']} · 음수 쪽 {calib['zneg']} (× 20일 변동성 × √5)",
          "", f"- 보정표 후보는 {calib['fitFrom']}~{calib['fitTo']} 예측과 {calib['labelsThrough']}까지 확정된 결과로 적합 → data/calib_purged.json"]
    out = ROOT / "reports" / "08_calib_purged.md"
    out.write_text("\n".join(L) + "\n", encoding="utf-8")
    log(f"보고서: {out}")


if __name__ == "__main__":
    main()
