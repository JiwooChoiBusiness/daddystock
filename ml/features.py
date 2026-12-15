"""시점(point-in-time) 피처 · 라벨.

규칙: t일 피처는 t일 장 마감까지의 데이터만 사용 (종목별 과거 롤링 + 같은 날 단면 순위).
      라벨은 t+1 시가 매수 → t+h 종가 매도 수익률 (시장 평균 대비 초과수익 포함).
모든 피처 함수는 tests/test_leakage.py 의 잘라내기 테스트를 통과해야 한다.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

BIG_BODY = 0.05  # 반등 패턴 첫 음봉 기준 (-5%)


def _g(df: pd.DataFrame, col: str):
    return df.groupby("code", sort=False)[col]


def _rsi(close: pd.Series, n: int = 14) -> pd.Series:
    d = close.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    return 100 - 100 / (1 + up / dn.replace(0, np.nan))


def _streak(sign: pd.Series) -> pd.Series:
    """같은 부호가 오늘까지 며칠 연속인지 (+면 양수, -면 음수, 0이면 0)"""
    grp = (sign != sign.shift()).cumsum()
    return sign * (sign.groupby(grp).cumcount() + 1) * (sign != 0)


def price_features(p: pd.DataFrame) -> pd.DataFrame:
    """p: prices.parquet (code·date 정렬). 반환: date, code + 피처"""
    p = p.sort_values(["code", "date"]).reset_index(drop=True)
    out = p[["date", "code", "market"]].copy()
    c = p["adj_close"]
    g = p.groupby("code", sort=False)
    for k in (1, 5, 20, 60):
        out[f"ret_{k}"] = c / g["adj_close"].shift(k) - 1
    for k in (5, 20, 60):
        ma = g["adj_close"].transform(lambda s, k=k: s.rolling(k, min_periods=k).mean())
        out[f"ma_gap_{k}"] = c / ma - 1
    out["body"] = (p["adj_close"] - p["adj_open"]) / p["adj_open"]
    out["range"] = (p["adj_high"] - p["adj_low"]) / g["adj_close"].shift(1)
    out["gap"] = p["adj_open"] / g["adj_close"].shift(1) - 1
    out["rsi14"] = g["adj_close"].transform(_rsi)
    out["vol20"] = g["ret"].transform(lambda s: s.rolling(20, min_periods=20).std())
    # 거래대금: 오늘 / 직전 20일 중앙값 (오늘 제외 기준선)
    base = g["value"].transform(lambda s: s.shift(1).rolling(20, min_periods=10).median())
    out["value_ratio"] = np.log1p(p["value"]) - np.log1p(base)
    out["log_mktcap"] = np.log(p["mktcap"].clip(lower=1))
    out["streak"] = g["ret"].transform(lambda s: _streak(np.sign(s).astype(int)))
    # 반등 패턴 (화면과 같은 정의, 전일 대비 등락률 기준): t-2 큰 하락, t-1 더 작은 하락, t 상승하며 t-2 시가 위 마감
    r2, r1 = g["ret"].shift(2), g["ret"].shift(1)
    o2 = g["adj_open"].shift(2)
    out["reversal"] = ((r2 <= -BIG_BODY) & (r1 < 0) & (-r1 < -r2) & (p["ret"] > 0) & (p["adj_close"] > o2)).astype(int)
    out["suspended"] = p["suspended"].astype(int)
    return out


def flow_features(f: pd.DataFrame, p: pd.DataFrame) -> pd.DataFrame:
    """투자자별 순매수 강도(순매수 금액 / 거래대금)와 연속 일수"""
    m = p[["date", "code", "value", "mktcap"]].merge(f, on=["date", "code"], how="left").sort_values(["code", "date"])
    out = m[["date", "code"]].copy()
    g = m.groupby("code", sort=False)
    for inv in ("ind", "frg", "inst"):
        v = m[f"{inv}_val"].fillna(0)
        out[f"{inv}_int"] = v / m["value"].replace(0, np.nan)
        out[f"{inv}_sum5_cap"] = v.groupby(m["code"]).transform(lambda s: s.rolling(5, min_periods=5).sum()) / m["mktcap"]
        out[f"{inv}_streak"] = v.groupby(m["code"]).transform(lambda s: _streak(np.sign(s).astype(int)))
    del g
    return out


def cross_section_ranks(feat: pd.DataFrame, cols: list[str]) -> pd.DataFrame:
    """같은 날 안에서만 백분위 순위 (전역 통계 사용 금지)"""
    r = feat.copy()
    for c in cols:
        r[f"{c}_rk"] = feat.groupby("date")[c].rank(pct=True)
    return r


def labels(p: pd.DataFrame, horizons=(1, 5, 20)) -> pd.DataFrame:
    """t일 신호 → t+1 시가 매수 → t+h 종가 매도. 시장(같은 날 전 종목 평균) 대비 초과수익 포함.
    시장의 거래일과 종목의 행이 일치하고 진입·청산일 모두 거래 가능할 때만 채점."""
    p = p.sort_values(["code", "date"]).reset_index(drop=True)
    g = p.groupby("code", sort=False)
    out = p[["date", "code"]].copy()
    entry = g["adj_open"].shift(-1)
    entry_ok = (entry > 0) & g["suspended"].shift(-1).eq(False)
    calendar = pd.Series(sorted(p["date"].unique()))
    for h in horizons:
        # 정답의 실제 확정일. 종목의 중간 행이 빠져도 다음 행으로 밀어 채점하지 않는다.
        end = p["date"].map(dict(zip(calendar, calendar.iloc[h:])))
        out[f"fwd_end_{h}"] = end
        exit_ = g["adj_close"].shift(-h)
        ok = entry_ok & g["date"].shift(-h).eq(end) & g["suspended"].shift(-h).eq(False) & (exit_ > 0)
        r = (exit_ / entry - 1).where(ok)
        out[f"fwd_{h}"] = r
        out[f"xs_{h}"] = r - r.groupby(out["date"]).transform("mean")
    return out


def _robust_z(x: pd.Series, code: pd.Series, n: int = 20) -> pd.Series:
    """오늘 값이 '직전 n일'(오늘 제외)의 중앙값에서 MAD 몇 배만큼 벗어났는지 — 이상치에 강한 z"""
    g = x.groupby(code, sort=False)
    med = g.transform(lambda s: s.shift(1).rolling(n, min_periods=10).median())
    mad = g.transform(lambda s: (s.shift(1) - s.shift(1).rolling(n, min_periods=10).median()).abs().rolling(n, min_periods=10).median())
    return (x - med) / (1.4826 * mad.replace(0, np.nan))


def anomaly_features(p: pd.DataFrame, f: pd.DataFrame | None = None) -> pd.DataFrame:
    """평소(직전 20거래일) 대비 이상 강도. f(수급)가 있으면 투자자별 순매수 강도 이상치도 포함"""
    p = p.sort_values(["code", "date"]).reset_index(drop=True)
    out = p[["date", "code"]].copy()
    code = p["code"]
    out["z_value"] = _robust_z(np.log1p(p["value"]), code)
    out["z_range"] = _robust_z((p["adj_high"] - p["adj_low"]) / p["adj_close"], code)
    out["z_absret"] = _robust_z(p["ret"].abs(), code)
    if f is not None and len(f):
        m = p[["date", "code", "value"]].merge(f, on=["date", "code"], how="left")
        for inv in ("ind", "frg", "inst"):
            out[f"z_{inv}"] = _robust_z(m[f"{inv}_val"].fillna(0) / m["value"].replace(0, np.nan), code)
    zc = [c for c in out.columns if c.startswith("z_")]
    out["anomaly_stat"] = out[zc].abs().max(axis=1, skipna=True)
    return out
