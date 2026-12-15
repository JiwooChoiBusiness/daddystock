"""11차 실험. 과거 연구 구간에서 ML2 입력을 한 묶음씩 추가한다.

마지막 60개 신호일을 30일씩 두 번 평가한다. 각 시작 전에 확정된 정답만 사용한다.
--screen은 학습 구간 안에서만 표본을 줄인다. 평가일 전체 명단과 미채점 종목은 보존한다.
"""
from __future__ import annotations

import argparse

from ml2_training import EPOCHS, SEED, log

import pandas as pd

from common import DATA
from cv import split_evaluation
from dataset import feature_columns, load
from exp06_lockbox import MIN_VALUE
from exp07_seq import run_fold
from ml2_inputs import CONTEXT, build_panel, prepare, with_krx_rank
from ml2_report import full_report, write_report


def run(data: pd.DataFrame, screen: bool, boundary: pd.Timestamp, krx_rank=False):
    if data["date"].max() >= boundary or data["fwd_end_5"].max() >= boundary:
        raise ValueError("연구 기간 밖의 시세 또는 정답")
    cols = feature_columns(data)
    log(f"연구 데이터 {len(data):,}행 · ML1 입력 {len(cols)}개")
    filt = [("date", "<", boundary)]
    prices = pd.read_parquet(DATA / "prices.parquet", filters=filt)
    if krx_rank:
        data = with_krx_rank(data, prices)
    parts = build_panel(prices, pd.read_parquet(DATA / "flows.parquet", filters=filt))
    del prices
    panel = parts[0]
    d = prepare(data, *parts)
    days = sorted(d.loc[d["fwd_end_5"].notna(), "date"].unique())[-60:]
    if len(days) < 60:
        raise ValueError("ML2 연구 평가 기간 부족")
    folder = DATA / (("ml2_screen" if screen else "ml2_research") + ("_krx" if krx_rank else ""))
    folder.mkdir(parents=True, exist_ok=True)
    folds = []
    for fold, dates in enumerate((days[:30], days[30:]), 1):
        fit, es, test = split_evaluation(d, dates[0])
        test = test[test["date"].isin(dates)].sort_values(["date", "code"]).copy()
        out = run_fold(fit, es, test, panel, cols, folder, fold, screen=screen,
                       variants=CONTEXT, epochs=min(3, EPOCHS) if screen else EPOCHS)
        out.to_parquet(folder / f"fold{fold}.parquet", index=False)
        folds.append(out)
    return pd.concat(folds, ignore_index=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screen", action="store_true", help="소규모 예비 실험")
    parser.add_argument("--krx-rank", action="store_true", help="거래소 등락률 순위로 학습하고 별도 저장")
    args = parser.parse_args()
    log("연구 기간 시세와 수급으로 학습 데이터 준비")
    data, boundary = load()
    scores = run(data[data["value"] >= MIN_VALUE], args.screen, boundary, args.krx_rank)
    if args.screen:
        report = write_report(scores, True, SEED, EPOCHS, krx_rank=args.krx_rank)
    else:
        report = full_report(EPOCHS, krx_rank=args.krx_rank)
    log(str(report))


if __name__ == "__main__":
    main()
