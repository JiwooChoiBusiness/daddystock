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
