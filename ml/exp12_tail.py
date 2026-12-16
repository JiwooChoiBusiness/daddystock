"""12차 실험. 기존 60일 연구 예측과 비교한다. --export는 별도로 전체 이력에서 두 모델을 만든다."""
from __future__ import annotations

import argparse

import numpy as np
import pandas as pd

from common import COST, DATA, ROOT
from cv import split_evaluation
from dataset import load
from exp06_lockbox import build_all
from ml2_report import block_ci, load_full_scores
from tail_models import KEYS, export, predict, prepare, train


def research(d, cols, boundary):
    ref, _ = load_full_scores(DATA / "ml2_research")
    if d.date.max() >= boundary or d.fwd_end_5.max() >= boundary:
        raise ValueError("연구 기간 밖의 시세 또는 정답")
    parts = []
    for fold, old in ref.groupby("fold"):
        fit, es, test = split_evaluation(d, old.date.min())
        test = test[test.date.isin(old.date.unique())].reset_index(drop=True)
        old = old.sort_values(KEYS).reset_index(drop=True)
        check = KEYS + ["fwd_5", "xs_5", "fwd_end_5"]
        pd.testing.assert_frame_equal(old[check], test[check], check_exact=True)
        scores = predict(train(fit, es, cols, old.date.min()), test, cols)
        scores[["ml1", "base", "breadth"]] = old[["ml1", "base", "breadth"]]
        scores["fold"] = fold
        parts.append(scores)
    return pd.concat(parts, ignore_index=True)


MODELS = {"ml1": "ML1", "base": "ML2 기본", "breadth": "ML2 상승 비중", "ml3": "ML3 순위", "ml4": "ML4 상위 점수"}


def daily_metrics(scores):
    if scores.duplicated(KEYS).any() or not np.isfinite(scores[[*MODELS, "risk"]]).all().all():
        raise ValueError("중복 종목 또는 예측 누락")
    days = []
    for date, group in scores.sort_values(KEYS).groupby("date"):
        observed = group.dropna(subset=["xs_5"])
        if len(observed) < 50:
            continue
        pos = observed.fwd_5.rank(ascending=False, method="first")
        k, tail = len(group) // 10, len(observed) // 10
        row = {"date": date, "fold": group.fold.iat[0], "random": tail / len(observed)}
        risk = group.nlargest(k, "risk", keep="first").index
        for key in ["ml3", "ml4"]:
            chosen = group.nlargest(k, key, keep="first").index
            row[key + "_overlap"] = len(chosen.intersection(risk)) / k
        for key in [*MODELS, "risk"]:
            # 먼저 명단을 고정한다. 거래정지 등으로 결과가 빠져도 차순위로 대체하지 않는다.
            picks = group.nlargest(k, key, keep="first").dropna(subset=["xs_5"])
            actual = pos.loc[picks.index]
            row[key + "_net"] = picks.xs_5.mean() - COST
            row[key + "_upper"] = (actual <= tail).mean()
            row[key + "_lower"] = (actual > len(observed) - tail).mean()
            row[key + "_miss"] = k - len(picks)
        days.append(row)
    return pd.DataFrame(days).set_index("date").dropna()


def write_report(scores):
    days = daily_metrics(scores)
    if len(days) != 60 or list(days.groupby("fold").size()) != [30, 30]:
        raise ValueError("두 구간의 공통 평가일 부족")
    lines = ["# ML3 순위 학습과 ML4 양쪽 꼬리 분류", "",
             f"기존 연구 구간 {days.index.min():%Y-%m-%d}~{days.index.max():%Y-%m-%d} · {len(days)}거래일 · "
             f"{len(scores):,}건 중 결과 미확인 {scores.xs_5.isna().sum():,}건.",
             "ML2 실험 때 사용한 날짜와 종목, 정답을 다시 대조했다. 이미 검토한 기간이므로 독립 검증으로 해석하지 않는다.",
             "각 30일 구간이 시작되기 전에 결과가 확정된 자료만 학습과 조기 종료에 썼다. ML1과 ML2는 당시 저장한 예측이다.",
             "거래대금 10억 원 이상에서 매일 상위 10% 명단을 먼저 정했다. 미채점 종목은 대체하지 않았다.",
             f"다음 거래일 시가부터 5거래일째 종가까지 대상 평균 대비 초과수익에서 왕복 비용 {COST:.2%}p를 뺐다.",
             "일별 평균 기준이며 95% 구간은 겹치는 수익률을 고려해 연속 5거래일씩 2,000번 재표집해 계산했다.", "",
             "| 모델 | 비용 후 | 95% 구간 | 전반 | 후반 | 실제 상위 10% | 실제 하위 10% | 선정 후 미채점 |",
             "|---|---:|---:|---:|---:|---:|---:|---:|"]
    for key, name in MODELS.items():
        net = days[key + "_net"]
        lo, hi = block_ci(net)
        a, b = net.groupby(days.fold).mean()
        lines.append(f"| {name} | {net.mean():+.3%} | {lo:+.2%} ~ {hi:+.2%} | {a:+.2%} | {b:+.2%} | "
                     f"{days[key + '_upper'].mean():.2%} | {days[key + '_lower'].mean():.2%} | {days[key + '_miss'].sum()} |")
    lines += ["", f"무작위로 고를 때 실제 상위 또는 하위에 들 비율의 일평균은 각각 {days.random.mean():.2%}다.",
              f"ML4에서 하위 점수가 높은 10% 중 실제 하위 비율은 {days.risk_lower.mean():.2%}다. "
              f"동일 명단의 실제 상위 비율은 {days.risk_upper.mean():.2%}다.",
              f"ML4의 상위 점수 상위 10% 중 {days.ml4_overlap.mean():.2%}가 하위 점수 상위 10%와 겹쳤다. "
              f"ML3 상위 10%와 ML4 하위 명단의 겹침은 {days.ml3_overlap.mean():.2%}다. 두 값 모두 날짜별 비율의 평균이다.",
              "상위 명단의 실제 하위 비율과 미채점 건수를 함께 확인한다. 결과가 없는 종목의 수익률은 알 수 없다.",
              "배포 후보는 이후 자료까지 포함해 별도로 학습한다. 이 표는 해당 가중치의 실전 성적이 아니다."]
    text = "\n".join(lines) + "\n"
    (ROOT / "reports/12_tail.md").write_text(text, encoding="utf-8")
    print(text)


def export_candidate(candidate=None):
    d, cols = prepare(build_all())
    cutoff = d.date.max() + pd.Timedelta(days=1)
    fit, es, _ = split_evaluation(d, cutoff)
    export(train(fit, es, cols, cutoff), es, d[d.date == d.date.max()], cols, candidate=candidate)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export", action="store_true")
    parser.add_argument("--report-only", action="store_true")
    args = parser.parse_args()
    path = DATA / "tail_research.parquet"
    if args.export:
        export_candidate()
    else:
        if not args.report_only:
            data, boundary = load()
            d, cols = prepare(data)
            del data
            research(d, cols, boundary).to_parquet(path, index=False)
        write_report(pd.read_parquet(path))


if __name__ == "__main__":
    main()
