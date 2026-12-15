"""ML2 실험과 내보내기에 공통으로 쓰는 시계열 및 당일 입력. 미래 날짜는 참조하지 않는다."""
from __future__ import annotations

import numpy as np
import pandas as pd

from common import research_universe
from dataset import RANK_COLS

L = 60
SEQ_COLS = ["r", "mr", "body", "range", "gap", "vr", "ind", "frg", "inst"]
TAB_COLS = [f"{c}_rk" for c in RANK_COLS]
KRX_TAB_COLS = ["krx_ret_1_rk" if c == "ret_1_rk" else c for c in TAB_COLS]
CONTEXT = {"base": [], "breadth": ["breadth"], "flow": ["frgDelta", "instDelta"]}
BATCH = 512


def with_krx_rank(data: pd.DataFrame, prices: pd.DataFrame):
    """분모는 1억 이상 연구 대상 전체다. 전일 자료가 없는 첫 행은 기존 1일 순위처럼 결측이다."""
    prices = prices.sort_values(["code", "date"])
    has_prev = prices.groupby("code").cumcount() > 0
    valid = research_universe(prices) & has_prev
    rank = prices.loc[valid, ["date", "code", "ret"]].copy()
    rank["krx_ret_1_rk"] = rank.groupby("date")["ret"].rank(pct=True)
    return data.merge(rank.drop(columns="ret"), on=["date", "code"], how="left", validate="one_to_one")


def build_panel(p: pd.DataFrame, flows: pd.DataFrame):
    """종목 × 날짜 × 일별 값 (float32). 거래정지일과 미상장일은 0."""
    p = p.sort_values(["code", "date"]).reset_index(drop=True)
    m = p.merge(flows[["date", "code", "ind_val", "frg_val", "inst_val"]], on=["date", "code"], how="left", validate="one_to_one")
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
    rows = v["code"].map(ci).to_numpy(), v["date"].map(di).to_numpy()
    panel[rows] = v[SEQ_COLS].to_numpy(np.float32)
    # 시장별 상승 비율은 종목 필터 전에 계산한다. 보합을 포함하고 거래정지를 제외한다.
    breadth = (r > 0).astype(float).where(ok).groupby([m["date"], m["market"]]).transform("mean")
    breadth_panel = np.zeros(panel.shape[:2], dtype=np.float32)
    breadth_panel[rows] = breadth.fillna(0.5)
    return panel, di, ci, breadth_panel


def prepare(d, panel, di, ci, breadth):
    """거래대금 필터를 이미 적용한 대상 집단의 5일 평균 수익률을 기준으로 정답을 만든다."""
    d = d.copy()
    d["di"] = d["date"].map(di)
    d["ci"] = d["code"].map(ci)
    if d[["ci", "di"]].isna().any().any():
        raise ValueError("ML2 시세 패널에 대상 종목 또는 날짜 누락")
    d = d[d["di"] >= L - 1].copy()
    d["xs_5"] = d["fwd_5"] - d.groupby("date")["fwd_5"].transform("mean")
    d["y"] = (d["xs_5"] > 0).astype(np.float32).where(d["xs_5"].notna())
    c, t = d["ci"].to_numpy(), d["di"].to_numpy()
    d["breadth"] = breadth[c, t] - 0.5
    # 각 5거래일의 일별 순매수/거래대금 평균 차이. 거래정지 및 미상장일은 시퀀스와 같이 0.
    for key, col in zip(CONTEXT["flow"], ("frg", "inst")):
        series = panel[c[:, None], t[:, None] + np.arange(-9, 1), SEQ_COLS.index(col)]
        d[key] = series[:, 5:].mean(axis=1) - series[:, :5].mean(axis=1)
    return d


def fit_scale(panel: np.ndarray, fit: pd.DataFrame) -> np.ndarray:
    """실제 학습 종목·날짜만 집계한다. 나중에 상장된 종목의 0 패딩이 표준편차에 섞이지 않는다."""
    if fit.empty:
        raise ValueError("ML2 학습 표본 없음")
    x = panel[fit["ci"].to_numpy(), fit["di"].to_numpy()]
    scale = x.std(axis=0, dtype=np.float64).astype(np.float32)
    if not np.isfinite(scale).all():
        raise ValueError("ML2 입력 표준편차 오류")
    return np.where(scale < 1e-7, 1.0, scale)


def tabular(df, variant):
    # 모든 실험에서 같은 초기 가중치와 입력 차원을 유지한다. 미사용 열은 0으로 고정.
    cols = KRX_TAB_COLS if "krx_ret_1_rk" in df else TAB_COLS
    tab = df[cols].fillna(0.5).to_numpy(np.float32)
    extra = np.zeros((len(df), 3), dtype=np.float32)
    for i, key in enumerate(("breadth", "frgDelta", "instDelta")):
        if key in CONTEXT[variant]:
            extra[:, i] = df[key]
    return np.column_stack([tab, extra])


class Batches:
    """(종목, 날짜) 색인 → 배치마다 패널에서 60일 창을 잘라 온다 (메모리 절약)."""

    def __init__(self, panel, df, scale, variant="base", train=False):
        self.panel = panel
        self.c, self.d = df["ci"].to_numpy(), df["di"].to_numpy()
        if not len(df) or self.d.min() < L - 1 or self.d.max() >= panel.shape[1]:
            raise ValueError("ML2 60거래일 입력 부족")
        self.tab = tabular(df, variant)
        self.y = df["y"].to_numpy(np.float32) if train else None
        self.scale = scale
        self.order = np.arange(len(df))
        self.off = np.arange(-L + 1, 1)

    def __len__(self):
        return int(np.ceil(len(self.c) / BATCH))

    def epoch(self, rng):
        if self.y is not None:
            rng.shuffle(self.order)

    def get(self, i):
        idx = self.order[i * BATCH : (i + 1) * BATCH]
        seq = self.panel[self.c[idx][:, None], self.d[idx][:, None] + self.off]
        seq = seq / self.scale
        out = (seq, self.tab[idx])
        return out if self.y is None else (out, self.y[idx])
