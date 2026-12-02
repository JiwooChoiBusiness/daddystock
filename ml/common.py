"""ML 실험 공용: 경로·환경변수 (값은 출력하지 않는다)."""
from __future__ import annotations

import datetime as dt
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
DATA = ROOT / "data"
RAW_PRICES = DATA / "raw" / "prices"   # KRX 공식 Open API 원본 (일자별 json.gz)
RAW_FLOWS = DATA / "raw" / "flows"     # 정보데이터시스템 투자자별 순매수 원본 (일자별 json.gz)
for p in (RAW_PRICES, RAW_FLOWS):
    p.mkdir(parents=True, exist_ok=True)


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    for line in (REPO / ".env.local").read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def weekdays(start: dt.date, end: dt.date) -> list[str]:
    """start~end 평일 YYYYMMDD (휴장일은 응답이 비어 건너뜀)"""
    out, d = [], start
    while d <= end:
        if d.weekday() < 5:
            out.append(d.strftime("%Y%m%d"))
        d += dt.timedelta(days=1)
    return out


# 봉인 구간(lockbox): 마지막 6개월은 모든 실험·튜닝이 끝날 때까지 보지 않는다.
import os

LOCKBOX_MONTHS = int(os.environ.get("ML_LOCKBOX_MONTHS", "6"))  # 시험 실행용 변경만 허용 — 본 실험은 6
COST = 0.0025  # 왕복 거래비용 가정 (수수료 + 매도세)


# 봉인 구간 시작일 고정 (2026-11-27 데이터 기준 6개월). 데이터가 늘어도 경계가 밀려 봉인 구간이 연구로 새지 않게.
LOCKBOX_FIXED = "2026-05-27"


def lockbox_start(max_date):
    import pandas as pd
    if os.environ.get("ML_LOCKBOX_MONTHS"):  # 시험 실행용 (짧은 데이터)
        return (pd.Timestamp(max_date) - pd.DateOffset(months=LOCKBOX_MONTHS)).normalize()
    return pd.Timestamp(LOCKBOX_FIXED)


def research_universe(p):
    """연구 대상: 스팩·우선주 제외, 그날 거래정지 제외, 거래대금 1억 미만 제외 (현실적으로 못 사는 종목)"""
    name = p["name"].astype(str)
    is_spac = name.str.contains("스팩|SPAC", case=False, regex=True)
    is_pref = name.str.contains(r"\d?우[A-Z]?$|우\(전환\)$", regex=True)
    return (~is_spac) & (~is_pref) & (~p["suspended"].astype(bool)) & (p["value"] >= 1e8)
