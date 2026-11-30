"""KRX 정보데이터시스템(로그인)으로 투자자별 순매수 백필 (재실행하면 이어서 받음).

비공식 경로라 천천히 받는다 (요청 간 1초). 하루 = 코스피·코스닥 × 개인·외국인·기관 6회.
사용: ml/.venv/Scripts/python ml/backfill_flows.py
저장: ml/data/raw/flows/YYYYMMDD.json.gz — {"basDd", "KOSPI": {"8000": [...], ...}, "KOSDAQ": {...}}
가격 백필(ml/data/raw/prices)에 있는 거래일만 받는다.
"""
from __future__ import annotations

import gzip
import json
import time

import requests

from common import RAW_FLOWS, RAW_PRICES, load_env

BASE = "https://data.krx.co.kr"
LOGIN_PAGE = f"{BASE}/contents/MDC/COMS/client/MDCCOMS001.cmd"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
MKT = {"KOSPI": "STK", "KOSDAQ": "KSQ"}
INVESTORS = {"8000": "individual", "9000": "foreign", "7050": "institution"}


def login(env: dict[str, str]) -> requests.Session:
    s = requests.Session()
    s.headers["User-Agent"] = UA
    s.get(LOGIN_PAGE, timeout=30)
    s.get(f"{BASE}/contents/MDC/COMS/client/view/login.jsp?site=mdc", timeout=30)
    form = {"mbrNm": "", "telNo": "", "di": "", "certType": "", "mbrId": env["KRX_LOGIN_ID"], "pw": env["KRX_LOGIN_PW"]}
    hdr = {"Referer": LOGIN_PAGE, "X-Requested-With": "XMLHttpRequest"}
    r = s.post(f"{BASE}/contents/MDC/COMS/client/MDCCOMS001D1.cmd", data=form, headers=hdr, timeout=30).json()
    if r.get("_error_code") == "CD011":
        r = s.post(f"{BASE}/contents/MDC/COMS/client/MDCCOMS001D1.cmd", data={**form, "skipDup": "Y"}, headers=hdr, timeout=30).json()
    if r.get("_error_code") != "CD001":
        raise RuntimeError(f"로그인 실패 {r.get('_error_code')}")
    return s


def fetch(s: requests.Session, market: str, inv: str, dd: str) -> list[dict] | None:
    r = s.post(
        f"{BASE}/comm/bldAttendant/getJsonData.cmd",
        data={"bld": "dbms/MDC/STAT/standard/MDCSTAT02401", "locale": "ko_KR", "mktId": MKT[market], "invstTpCd": inv,
              "strtDd": dd, "endDd": dd, "share": "1", "money": "1", "csvxls_isNo": "false"},
        headers={"Referer": f"{BASE}/contents/MDC/MDI/mdiLoader/index.cmd?menuId=MDC0201020303", "X-Requested-With": "XMLHttpRequest"},
        timeout=30,
    )
    if r.text.strip() == "LOGOUT":
        return None  # 세션 만료 → 재로그인
    r.raise_for_status()
    return r.json().get("output", [])


def main() -> None:
    env = load_env()
    days = sorted(p.name[:8] for p in RAW_PRICES.glob("*.json.gz"))
    todo = [d for d in days if not (RAW_FLOWS / f"{d}.json.gz").exists()]
    print(f"거래일 {len(days)}일 중 남은 {len(todo)}일")
    s = login(env)
    for i, dd in enumerate(todo):
        data: dict = {"basDd": dd, "KOSPI": {}, "KOSDAQ": {}}
        for m in ("KOSPI", "KOSDAQ"):
            for inv in INVESTORS:
                for attempt in range(4):
                    try:
                        rows = fetch(s, m, inv, dd)
                        if rows is None:
                            s = login(env)
                            continue
                        data[m][inv] = rows
                        break
                    except (requests.RequestException, ValueError) as e:
                        print(f"  {dd} {m} {inv} {type(e).__name__} 재시도")
                        time.sleep(5 * (attempt + 1))
                else:
                    raise RuntimeError(f"{dd} {m} {inv} 실패")
                time.sleep(1.0)
        with gzip.open(RAW_FLOWS / f"{dd}.json.gz", "wt", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        if (i + 1) % 20 == 0:
            print(f"{i + 1}/{len(todo)} {dd}")
    print("완료")


if __name__ == "__main__":
    main()
