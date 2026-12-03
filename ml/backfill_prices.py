"""KRX 공식 Open API로 과거 일봉 백필 (재실행하면 이어서 받음).

사용: ml/.venv/Scripts/python ml/backfill_prices.py --years 3
저장: ml/data/raw/prices/YYYYMMDD.json.gz  — {"basDd", "KOSPI": [...], "KOSDAQ": [...]} 원본 필드 그대로
휴장일은 빈 목록이라 "_holiday" 표시 파일만 남긴다.
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import json
import time

import requests

from common import RAW_PRICES, load_env, weekdays

BASE = "https://data-dbg.krx.co.kr/svc/apis/sto"
ENDPOINT = {"KOSPI": "stk_bydd_trd", "KOSDAQ": "ksq_bydd_trd"}


def fetch(key: str, market: str, dd: str) -> list[dict]:
    for attempt in range(5):
        try:
            r = requests.get(f"{BASE}/{ENDPOINT[market]}", params={"basDd": dd}, headers={"AUTH_KEY": key}, timeout=30)
            if r.status_code == 200:
                return r.json().get("OutBlock_1", [])
            print(f"  {market} {dd} HTTP {r.status_code}")
        except requests.RequestException as e:
            print(f"  {market} {dd} {type(e).__name__}")
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"{market} {dd} 실패")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=int, default=3)
    ap.add_argument("--end", default=None, help="YYYYMMDD (기본: 어제)")
    a = ap.parse_args()
    key = load_env()["KRX_API_KEY"]
    end = dt.datetime.strptime(a.end, "%Y%m%d").date() if a.end else dt.date.today() - dt.timedelta(days=1)
    start = end.replace(year=end.year - a.years) - dt.timedelta(days=40)  # 피처 워밍업 여유
    days = weekdays(start, end)
    done = skipped = 0
    for i, dd in enumerate(days):
        out = RAW_PRICES / f"{dd}.json.gz"
        hol = RAW_PRICES / f"{dd}._holiday"
        if out.exists() or hol.exists():
            skipped += 1
            continue
        data = {"basDd": dd}
        for m in ("KOSPI", "KOSDAQ"):
            data[m] = fetch(key, m, dd)
            time.sleep(0.3)
        if not data["KOSPI"] and not data["KOSDAQ"]:
            # 최근 이틀은 아직 공개 전일 수 있어(KRX는 D+1 08:00 공개) 휴장일로 표시하지 않는다
            if dd < (dt.date.today() - dt.timedelta(days=2)).strftime("%Y%m%d"):
                hol.touch()
        else:
            with gzip.open(out, "wt", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False)
            done += 1
        if (i + 1) % 25 == 0:
            print(f"{i + 1}/{len(days)} {dd} 저장 {done}")
    print(f"완료: 새로 {done}일, 기존 {skipped}일, 범위 {days[0]}~{days[-1]}")


if __name__ == "__main__":
    main()
