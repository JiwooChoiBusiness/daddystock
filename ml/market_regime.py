"""시장 상황은 당일 종가까지만 사용한다. 모델 순위와 미래 수익률은 받지 않는다."""
from __future__ import annotations

import numpy as np
import pandas as pd

from common import research_universe
from dataset import check_market_days


def market_returns(prices):
    """전날 연구 대상 중 당일 거래한 종목의 KRX 등락률을 동일 가중한다."""
    check_market_days(prices, None)
    if prices.duplicated(["date", "code"]).any():
        raise ValueError("시세 중복")
    p = prices.sort_values(["code", "date"])
    days = pd.DatetimeIndex(p.date.unique()).sort_values()
    seq = pd.Series(days.get_indexer(p.date), index=p.index)
    prev = research_universe(p).groupby(p.code).shift(fill_value=False)
    consecutive = seq.groupby(p.code).diff() == 1
    active = prev & consecutive & ~p.suspended.astype(bool) & np.isfinite(p.ret)
    # 신규 상장·권리 변동 등 극단치의 영향을 지표에서만 제한한다.
    r = p.ret[active].clip(-0.30, 0.30)
    return r.groupby(p.date).mean().reindex(days)


def classify(returns):
    """20일 수익률과 표준편차, 오늘을 제외한 직전 100개 표준편차의 75% 분위."""
    if not returns.index.is_monotonic_increasing or not returns.index.is_unique:
        raise ValueError("거래일 순서 오류")
    change = (1 + returns).rolling(20).apply(np.prod, raw=True) - 1
    vol = returns.rolling(20).std()
    threshold = vol.shift(1).rolling(100).quantile(0.75)
    valid = threshold.notna() & vol.notna() & change.notna()
    trend = np.select([change > 0.03 + 1e-12, change < -0.03 - 1e-12], ["up", "down"], "flat")
    table = pd.DataFrame(dict(trend=trend, highVol=vol > threshold + 1e-12, return20=change,
                              vol20=vol, cutoff=threshold), index=returns.index)
    return table[valid]
