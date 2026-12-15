"""원본(json.gz) → 분석용 Parquet.

prices.parquet: date, code, market, name, open, high, low, close, volume, value, mktcap, shares, chg_pct,
                suspended, adj_close, adj_open, adj_high, adj_low, ret (수정 일간수익률)
flows.parquet : date, code, market, {ind,frg,inst}_val (순매수 금액, 원), {ind,frg,inst}_vol (주)

수정주가: KRX 등락률(FLUC_RT)은 액면분할·증자 후 조정된 기준가 대비라서,
등락률을 이어 곱한 값이 곧 수정 종가다 (가격 단절 자동 처리). 시가·고가·저가는 같은 비율로 조정.
"""
from __future__ import annotations

import gzip
import json

import numpy as np
import pandas as pd

from common import DATA, RAW_FLOWS, RAW_PRICES

NUM = {
    "TDD_OPNPRC": "open", "TDD_HGPRC": "high", "TDD_LWPRC": "low", "TDD_CLSPRC": "close",
    "ACC_TRDVOL": "volume", "ACC_TRDVAL": "value", "MKTCAP": "mktcap", "LIST_SHRS": "shares", "FLUC_RT": "chg_pct",
}


def _num(s: pd.Series) -> pd.Series:
    return pd.to_numeric(s.astype(str).str.replace(",", "", regex=False).str.strip(), errors="coerce")


def build_prices() -> pd.DataFrame:
    frames = []
    for p in sorted(RAW_PRICES.glob("*.json.gz")):
        d = json.load(gzip.open(p, "rt", encoding="utf-8"))
        for m in ("KOSPI", "KOSDAQ"):
            if d.get(m):
                f = pd.DataFrame(d[m])
                f["market"] = m
                frames.append(f)
    raw = pd.concat(frames, ignore_index=True)
    df = pd.DataFrame({
        "date": pd.to_datetime(raw["BAS_DD"], format="%Y%m%d"),
        "code": raw["ISU_CD"].astype(str).str.strip(),
        "market": raw["market"],
        "name": raw["ISU_NM"].astype(str).str.strip(),
    })
    for k, v in NUM.items():
        df[v] = _num(raw[k])
    df = df[df["code"].str.fullmatch(r"[0-9A-Z]{6}") & (df["close"] > 0)]
    df = df.drop_duplicates(["date", "code"]).sort_values(["code", "date"]).reset_index(drop=True)

    # 거래정지: 시가 0 / 거래량 0 → 시가·고가·저가를 종가로 채움 (수익률 0)
    df["suspended"] = (df["open"] <= 0) | (df["volume"] <= 0)
    for c in ("open", "high", "low"):
        df.loc[df[c] <= 0, c] = df.loc[df[c] <= 0, "close"]

    # 수정 종가 = 첫날 종가 × Π(1 + 등락률) — 종목별 누적
    df["ret"] = df["chg_pct"].fillna(0) / 100
    first = df.groupby("code")["close"].transform("first")
    growth = (1 + df["ret"]).groupby(df["code"]).cumprod()
    first_ret = (1 + df["ret"]).groupby(df["code"]).transform("first")
    df["adj_close"] = first * growth / first_ret  # 첫날은 원래 종가
    factor = df["adj_close"] / df["close"]
    for c in ("open", "high", "low"):
        df[f"adj_{c}"] = df[c] * factor
    return df


def build_flows() -> pd.DataFrame:
    key = {"8000": "ind", "9000": "frg", "7050": "inst"}
    recs = []
    for p in sorted(RAW_FLOWS.glob("*.json.gz")):
        d = json.load(gzip.open(p, "rt", encoding="utf-8"))
        date = pd.Timestamp(d["basDd"])
        for m in ("KOSPI", "KOSDAQ"):
            for investor in key:
                if not d.get(m, {}).get(investor):
                    raise ValueError(f"수급 원본 누락 {date:%Y-%m-%d} {m} {key[investor]}")
            for inv, rows in d.get(m, {}).items():
                for r in rows:
                    recs.append((date, str(r["ISU_SRT_CD"]).strip(), m, key[inv], r["NETBID_TRDVAL"], r["NETBID_TRDVOL"]))
    if not recs:
        return pd.DataFrame()
    f = pd.DataFrame(recs, columns=["date", "code", "market", "inv", "val", "vol"])
    f["val"] = _num(f["val"])
    f["vol"] = _num(f["vol"])
    wide = f.pivot_table(index=["date", "code", "market"], columns="inv", values=["val", "vol"], aggfunc="first")
    wide.columns = [f"{inv}_{k}" for k, inv in wide.columns]
    return wide.reset_index().fillna(0)  # 목록에 없음 = 그 투자자 거래 없음 = 0


def main() -> None:
    prices = build_prices()
    prices.to_parquet(DATA / "prices.parquet", index=False)
    print(f"prices: {len(prices):,}행 · {prices['code'].nunique():,}종목 · {prices['date'].min():%Y-%m-%d}~{prices['date'].max():%Y-%m-%d}")
    # 수정주가 점검: 수정 수익률과 원 종가 수익률이 크게 다른 날 = 액면분할·증자 등 (보고용)
    raw_ret = prices.groupby("code")["close"].pct_change()
    jumps = prices[(raw_ret - prices["ret"]).abs() > 0.3]
    print(f"가격 단절(수정 처리된) 사례: {len(jumps):,}건 — 예: {jumps[['date', 'name']].head(3).to_dict('records')}")
    flows = build_flows()
    if len(flows):
        flows.to_parquet(DATA / "flows.parquet", index=False)
        print(f"flows: {len(flows):,}행 · {flows['date'].nunique()}일")
    else:
        print("flows: 아직 없음")
    assert np.isfinite(prices["adj_close"]).all(), "수정 종가에 NaN/inf"


if __name__ == "__main__":
    main()
