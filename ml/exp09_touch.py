"""9차: 목표가·손절가 '5거래일 안에 먼저 닿을 확률' 표.

방법 (단순하고 검증 가능하게):
  오늘 종가 기준으로 위로 u·σ, 아래로 d·σ 떨어진 가격(σ = 최근 20일 일간 수익률 표준편차)에
  다음 5거래일 장중 고가·저가가 언제 처음 닿는지 3년치 전 종목(연구 대상: 스팩·우선주·정지 제외, 거래대금 1억+)에서 센다.
  → u, d 칸(0.25σ ~ 10σ)마다 '위 먼저 / 아래 먼저 / 같은 날 둘 다 / 둘 다 안 닿음' 비율, 그리고 위·아래 각각 '닿을' 비율.
검증: 2025년 말까지로 만든 표 → 2026년 실제와 비교 (칸별 평균 |예측−실제|), 변동성 낮은·높은 종목 따로도.
산출: reports/09_touch.md, ../lib/ml/touch.json (전체 기간으로 만든 표)
"""
from __future__ import annotations

import datetime as dt
import json

import numpy as np
import pandas as pd

from common import DATA, REPO, ROOT, research_universe

H = 5
GRID = np.round(np.arange(0.25, 10.01, 0.25), 2)


def log(m: str) -> None:
    print(f"[{dt.datetime.now():%H:%M:%S}] {m}", flush=True)


def first_days(p: pd.DataFrame):
    """종목·날짜별: 위로 GRID[i]σ에 처음 닿는 날(1~5, 못 닿으면 6), 아래로 GRID[j]σ도 같게"""
    p = p.sort_values(["code", "date"]).reset_index(drop=True)
    g = p.groupby("code", sort=False)
    sig = g["ret"].transform(lambda s: s.rolling(20, min_periods=20).std())
    ref = p["adj_close"]
    hi = np.full((len(p), H), -np.inf)
    lo = np.full((len(p), H), np.inf)
    for k in range(1, H + 1):
        nh = g["adj_high"].shift(-k)
        nl = g["adj_low"].shift(-k)
        susp = g["suspended"].shift(-k).astype("boolean").fillna(True).astype(bool)
        h = (nh / ref - 1).where(~susp & (nh > 0))
        l = (nl / ref - 1).where(~susp & (nl > 0))
        hi[:, k - 1] = (h / sig).fillna(-np.inf).to_numpy()
        lo[:, k - 1] = (l / sig).fillna(np.inf).to_numpy()
    # 5일 뒤 행이 실제로 있는지 (마지막 5일·상장폐지 직전 제외)
    dates = sorted(p["date"].unique())
    end = p["date"].map(dict(zip(dates, dates[H:])))
    has_future = g["date"].shift(-H).eq(end).to_numpy()
    ok = has_future & (sig > 0).to_numpy() & research_universe(p).to_numpy()
    cmax = np.maximum.accumulate(hi, axis=1)[ok]
    cmin = np.minimum.accumulate(lo, axis=1)[ok]
    up = (1 + (cmax[:, :, None] < GRID[None, None, :]).sum(axis=1)).astype(np.int8)  # (N, 40)
    dn = (1 + (cmin[:, :, None] > -GRID[None, None, :]).sum(axis=1)).astype(np.int8)
    return p.loc[ok, ["date", "code"]].assign(end=end[ok]).reset_index(drop=True), sig[ok].to_numpy(), up, dn


def tables(up: np.ndarray, dn: np.ndarray) -> dict:
    n = len(GRID)
    uf = np.zeros((n, n)); df = np.zeros((n, n)); same = np.zeros((n, n))
    for i in range(n):
        u = up[:, i]
        for j in range(n):
            d = dn[:, j]
            uf[i, j] = np.mean(u < d)
            df[i, j] = np.mean(d < u)
            same[i, j] = np.mean((u == d) & (u <= H))
    return {"upTouch": (up <= H).mean(axis=0), "dnTouch": (dn <= H).mean(axis=0), "upFirst": uf, "dnFirst": df, "same": same}


def main() -> None:
    log("시세 읽는 중")
    p = pd.read_parquet(DATA / "prices.parquet", columns=["date", "code", "name", "adj_close", "adj_high", "adj_low", "ret", "suspended", "value"])
    keys, sig, up, dn = first_days(p)
    log(f"표본 {len(keys):,}건 ({keys['date'].min():%Y-%m-%d}~{keys['date'].max():%Y-%m-%d})")
    sel = GRID <= 4  # 실제로 쓰일 범위 (위아래 4σ 안)

    def diff(a: dict, b: dict) -> dict:
        return {k: float(np.abs(a[k][np.ix_(sel, sel)] - b[k][np.ix_(sel, sel)]).mean()) if a[k].ndim == 2 else float(np.abs(a[k][sel] - b[k][sel]).mean()) for k in ("upFirst", "dnFirst", "upTouch", "dnTouch")}

    # 변동성 3그룹 (σ 경계는 학습 구간에서): 같은 '몇 σ'라도 차분한 종목과 출렁이는 종목은 닿는 비율이 다름
    tr = (keys["end"] < "2026-01-01").to_numpy()
    te = (keys["date"] >= "2026-01-01").to_numpy()
    q = np.quantile(sig[tr], [1 / 3, 2 / 3])
    grp = np.digitize(sig, q)  # 0 차분 / 1 보통 / 2 출렁
    names = ["차분한 종목", "보통 종목", "출렁이는 종목"]
    single = tables(up[tr], dn[tr])
    rows_v = []
    for gi, name in enumerate(names):
        m_tr, m_te = tr & (grp == gi), te & (grp == gi)
        e_grp = diff(tables(up[m_tr], dn[m_tr]), tables(up[m_te], dn[m_te]))
        e_one = diff(single, tables(up[m_te], dn[m_te]))
        rows_v.append((name, e_one, e_grp))
        log(f"{name}: 한 표 " + ", ".join(f"{k} {v:.3f}" for k, v in e_one.items()) + " → 그룹 표 " + ", ".join(f"{k} {v:.3f}" for k, v in e_grp.items()))

    # 운영용: 전체 기간, 그룹 경계도 전체 기간 σ로
    qa = np.quantile(sig, [1 / 3, 2 / 3])
    ga = np.digitize(sig, qa)
    r4 = lambda a: np.round(np.asarray(a), 4).tolist()  # noqa: E731
    groups = []
    for gi in range(3):
        t = tables(up[ga == gi], dn[ga == gi])
        groups.append({k: r4(v) for k, v in t.items()})
    worst = max(max(e.values()) for _, _, e in rows_v)
    out = {
        "fitFrom": f"{keys['date'].min():%Y-%m-%d}", "fitTo": f"{keys['date'].max():%Y-%m-%d}", "horizon": H, "grid": GRID.tolist(),
        "sigmaCuts": [round(float(x), 5) for x in qa], "groups": groups,
        "check": {"worstGroupErr2026": round(worst, 4)},
    }
    (REPO / "lib" / "ml" / "touch.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")

    L = ["# 9차: 목표가·손절가 5거래일 안에 먼저 닿을 확률", "",
         f"- 실행: {dt.datetime.now():%Y-%m-%d %H:%M} · 표본 {len(keys):,}건 ({out['fitFrom']}~{out['fitTo']}) · 기준: 오늘 종가, 다음 5거래일 장중 고가·저가",
         "- 칸: 위·아래로 하루 변동성(σ, 최근 20일)의 몇 배 떨어진 가격인지 (0.25σ 간격, 10σ까지) · 변동성 3그룹별 표",
         f"- 그룹 경계(σ): 차분 < {qa[0]:.4f} ≤ 보통 < {qa[1]:.4f} ≤ 출렁", "",
         "## 검증 (2025년까지로 만든 표 → 2026년 실제, 4σ 안 칸 평균 |예측−실제|)", "",
         "| 종목 | 표 하나: 위 먼저 / 아래 먼저 / 위 닿음 / 아래 닿음 | 그룹별 표: 위 먼저 / 아래 먼저 / 위 닿음 / 아래 닿음 |", "|---|---|---|"]
    for name, e1, e2 in rows_v:
        L.append(f"| {name} | {e1['upFirst']:.1%}p / {e1['dnFirst']:.1%}p / {e1['upTouch']:.1%}p / {e1['dnTouch']:.1%}p | {e2['upFirst']:.1%}p / {e2['dnFirst']:.1%}p / {e2['upTouch']:.1%}p / {e2['dnTouch']:.1%}p |")
    L += ["", "## 예시 (전체 기간, 보통 종목 표)", "", "| 목표 위 | 손절 아래 | 목표 먼저 | 손절 먼저 |", "|---|---|---:|---:|"]
    gmid = groups[1]
    for u, d in ((1, 1), (2, 2), (2, 1), (3, 2), (4, 2)):
        i, j = int(u / 0.25) - 1, int(d / 0.25) - 1
        L.append(f"| {u}σ | {d}σ | {gmid['upFirst'][i][j]:.0%} | {gmid['dnFirst'][i][j]:.0%} |")
    (ROOT / "reports" / "09_touch.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    log(f"보고서·표 저장 · 그룹별 최대 오차 {worst:.3f}")


if __name__ == "__main__":
    main()
