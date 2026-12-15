"""15차. 확정된 당일 순위로만 ML4 주의 필터의 제외·현금·차순위 명단을 만든다."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from common import COST, DATA, ROOT
from exp13_cross import replay
from exp14_regimes import START, fmt, grade, interval, load, offsets, rate, regimes

MODELS = {"ml1": "ML1", "base": "ML2 기본형", "ens": "ML1·2 평균", "ml3": "ML3"}
INPUTS = ["ml1", "base", "ml3", "risk"]


@dataclass(frozen=True)
class Plan:
    original: np.ndarray
    removed: np.ndarray
    kept: np.ndarray
    added: np.ndarray


def plans(signals):
    """단일 날짜, 코드 순 원점수만 받는다. 위치 인덱스는 정답을 붙이기 전 확정한다."""
    if (not signals.index.is_unique or not signals.index.is_monotonic_increasing
            or len(signals) < 10 or not np.isfinite(signals[INPUTS]).all().all()):
        raise ValueError("종목 순서·중복·점수·표본 확인 필요")
    k = len(signals) // 10

    def order(series):
        return np.argsort(-series.to_numpy(dtype=float), kind="stable")

    blocked = np.zeros(len(signals), dtype=bool)
    blocked[order(signals.risk)[:k]] = True
    # lib/ml/score.ts와 같이 동점에 평균 백분위를 부여하고, 마지막 동점은 종목코드 순.
    pct = signals[["ml1", "base"]].rank(pct=True)
    ens = (pct.ml1 + pct.base) / 2
    result = {}
    for m in MODELS:
        ranked = order(ens if m == "ens" else signals[m])
        original, rest = ranked[:k], ranked[k:]
        removed = original[blocked[original]]
        kept = original[~blocked[original]]
        added = rest[~blocked[rest]][:len(removed)]
        result[m] = Plan(original, removed, kept, added)
    return result


def outcomes(returns):
    """14차와 동일한 전체 채점 종목 기준으로 실제 상·하위 10%를 구한다."""
    valid = returns.notna()
    n = int(valid.sum())
    if n < 50 or not np.isfinite(returns[valid]).all():
        raise ValueError("확정 수익률 오류 또는 일별 채점 표본 부족")
    pos = returns.rank(ascending=False, method="first")
    return np.column_stack([returns - COST, (pos > n - n // 10).where(valid),
                            (pos <= n // 10).where(valid)]).astype(float)


def evaluate(plan, facts):
    """비용 후 수익률, 실제 하위 비율, 실제 상위 비율을 같은 날짜에서 대조한다."""
    def measure(indices):
        observed = facts[indices]
        observed = observed[np.isfinite(observed[:, 0])]
        if not len(observed):
            return 0, np.full(3, np.nan)
        return len(observed), observed.mean(axis=0)

    k, m = len(plan.original), len(plan.removed)
    n, before = measure(plan.original)
    nr, rejected = measure(plan.removed)
    nk, kept = measure(plan.kept)
    na = int(np.isfinite(facts[plan.added, 0]).sum())
    nf, after = measure(np.concatenate([plan.kept, plan.added]))
    if not n or not nf or (len(plan.kept) and not nk):
        raise ValueError("비교할 명단의 채점 결과가 없음")
    # 남은 종목의 결과가 일부 빠져도 사전에 정한 현금 비중은 유지한다.
    cash = kept[0] * (1 - m / k) if m < k else 0.0
    complete = n == nf == k
    # 완전 채점일의 대조군. 같은 차순위를 넣고 원래 k개 중 m개만 균등 무작위로 뺄 때의 기댓값.
    # 따라서 차이는 어느 종목을 제외했는지에만 좌우된다.
    if complete:
        random_fill = before * (1 - m / k) + facts[plan.added].sum(axis=0) / k
        selection = after - random_fill
    else:
        selection = np.full(3, np.nan)
    return dict(k=k, removed=m, observed=n, scored_removed=nr, scored_added=na, scored_fill=nf,
                before=before[0], lower=before[1], upper=before[2], rejected=rejected[0],
                cash=cash, kept_lower=kept[1], refill=after[0], refill_lower=after[1], refill_upper=after[2],
                cash_delta=cash - before[0], delta=after[0] - before[0], lower_delta=after[1] - before[1],
                upper_delta=after[2] - before[2], complete=complete,
                selection=selection[0], selection_lower=selection[1])


def same_size_control(plan, vol):
    """제외할 수와 차순위 종목은 고정하고 최초 명단 안의 변동성 순으로만 제외한다."""
    # 입력 행은 코드 순. 변동성 동점도 코드 순으로 정한다.
    original = np.sort(plan.original)
    m = len(plan.removed)
    if not m:
        return plan
    ordered = original[np.argsort(-vol[original], kind="stable")]
    if m and vol[ordered[m - 1]] < 0:
        raise ValueError("동일 규모 대조군의 변동성 이력 부족")
    removed = ordered[:m]
    return Plan(plan.original, removed, plan.original[~np.isin(plan.original, removed)], plan.added)


def evaluate_days(scores):
    rows = {m: [] for m in MODELS}
    for date, part in scores.groupby("date", sort=True):
        day = part.set_index("code").sort_index()
        fixed = plans(day[INPUTS])
        matched = {}
        if "vol20" in day:
            vol = day.vol20.fillna(-1).to_numpy()
            matched = {m: same_size_control(p, vol) for m, p in fixed.items()}
        facts = outcomes(day.fwd_5)
        for model, plan in fixed.items():
            stats = evaluate(plan, facts)
            if matched:
                other = evaluate(matched[model], facts)
                for key in ("delta", "lower_delta"):
                    stats["matched_" + key] = stats[key] - other[key] if stats["complete"] else np.nan
            rows[model].append(dict(date=date, **stats))
    return {m: pd.DataFrame(records).set_index("date") for m, records in rows.items()}


def with_volatility(scores, prices):
    """features.py의 vol20 정의로 같은 크기의 단순 주의 명단을 만든다."""
    p = prices.sort_values(["code", "date"])
    p["vol20"] = p.groupby("code").ret.transform(lambda r: r.rolling(20).std())
    control = scores.merge(p[["date", "code", "vol20"]], on=["date", "code"], how="left", validate="one_to_one")
    days = control.groupby("date").vol20
    if (days.count() < days.size() // 10).any():
        raise ValueError("변동성 비교에 필요한 가격 이력 부족")
    return control


def check_reference(scores, results):
    """원 명단과 ML3·ML4 중복은 14차의 독립 계산 및 앱 판정 함수와 일별로 대조한다."""
    reference, _ = grade(scores, replay(scores))
    for m in ("ml1", "base", "ml3"):
        src = reference[m]
        got = results[m]
        pd.testing.assert_index_equal(src.index, got.index, check_names=False)
        np.testing.assert_allclose(got[["k", "observed", "before", "lower", "upper"]],
                                   src[["selected", "n", "absolute", "lower", "upper"]], rtol=0, atol=1e-12)
    np.testing.assert_allclose(results["ml3"][["removed", "scored_removed", "rejected"]],
                               reference["flagged"][["selected", "n", "absolute"]], rtol=0, atol=1e-12)


def ci(df, metric, mask=None):
    """무변경일은 0으로 유지하고, 시장 밖 날짜는 제거하지 않고 비워 둔다."""
    values = df[metric] if mask is None else df[metric].where(mask)
    if ((df.removed > 0) & values.notna()).sum() < 10:
        return "변경일 부족"
    return interval(values, "%p")


def pp(value):
    return fmt(value, "%p")


def change(d, column, mask=None):
    values = d[column] if mask is None else d[column].where(mask)
    return f"{pp(values.mean())} {ci(d, column, mask)}"


def overview(part):
    lines = ["| 원 명단 | 변경일 | 제외 / 선정 | 기존 수익률 | 현금 수익률 | 교체 수익률 | 교체 - 기존 [95% 구간] |",
             "|---|---:|---:|---:|---:|---:|---:|"]
    for key, label in MODELS.items():
        d = part[key]
        lines.append(f"| {label} | {(d.removed > 0).sum()} / {len(d)} | {d.removed.sum():,} / {d.k.sum():,} | "
                     f"{fmt(d.before.mean())} | {fmt(d.cash.mean())} | {fmt(d.refill.mean())} | {change(d, 'delta')} |")
    lines += ["", "| 원 명단 | 실제 하위 기존 → 교체 | 하위 비율 변화 [95% 구간] | 실제 상위 기존 → 교체 | 상위 비율 변화 [95% 구간] |",
              "|---|---:|---:|---:|---:|"]
    for key, label in MODELS.items():
        d = part[key]
        lines.append(f"| {label} | {d.lower.mean():.2%} → {d.refill_lower.mean():.2%} | {change(d, 'lower_delta')} | "
                     f"{d.upper.mean():.2%} → {d.refill_upper.mean():.2%} | {change(d, 'upper_delta')} |")
    return lines


def controls(d, v):
    # 같은 크기의 전체 주의 명단이라도 최초 상위 명단과 겹치는 수는 다르다.
    full = d[d.complete]
    # 원래 명단을 그대로 유지하며 동일한 비중만 현금으로 옮긴 대조군.
    scaled = d.before * (1 - d.removed / d.k)
    selection = d.cash - scaled
    n = len(d) // 10
    worst = [fmt(d[col].nsmallest(n).mean()) for col in ("before", "cash", "refill")]
    return [
        f"평균 {rate((d.removed / d.k).mean())}를 제외했다. 현금 보유 시 비용 후 수익률 차이는 {change(d, 'cash_delta')}다. "
        f"남은 주식 중 실제 하위 비율은 {d.kept_lower.mean():.2%}다.",
        f"같은 날 원래 종목 전부의 투자 비중을 똑같은 비율로 줄이고 동일한 현금을 남겼을 때의 수익률은 {fmt(scaled.mean())}다. "
        f"비중 축소로 {pp((scaled - d.before).mean())}, 같은 현금 비중에서 ML4로 종목을 골라 제외한 효과로 "
        f"{pp(selection.mean())} {interval(selection, '%p')} 차이가 났다.",
        f"각 방식에서 수익률이 가장 낮았던 {n}일의 평균은 기존 {worst[0]}, 현금 {worst[1]}, 교체 {worst[2]}다. "
        "현금은 주식 비중도 줄이므로 종목 선별 효과와 구분해야 한다.", "",
        "### 단순 변동성 필터와 비교", "",
        f"당일 전체 후보 중 일간 등락률의 최근 20개 관측치 표준편차가 높은 10%를 주의로 분류하면 "
        f"{v.removed.sum():,}건을 교체한다. ML4는 {d.removed.sum():,}건을 교체한다. "
        "20개 관측치가 없는 종목은 변동성 주의 순위에서 뒤로 보냈다.", "",
        "| 지표 | ML4 적용 효과 | 변동성 적용 효과 | ML4 - 변동성 [95% 구간] |",
        "|---|---:|---:|---:|",
        *[f"| {title} | {pp(d[col].mean())} | {pp(v[col].mean())} | {pp((d[col] - v[col]).mean())} "
          f"{interval(d[col] - v[col], '%p')} |"
          for title, col in [("수익률", "delta"), ("하위 비율", "lower_delta"), ("상위 비율", "upper_delta")]],
        "",
        "### 제외할 종목만 바꾼 비교", "",
        f"기존과 교체 명단 모두 빠짐없이 채점된 {len(full)}/{len(d)}일로 한정했다. "
        "제외 건수와 새로 넣는 종목은 ML4 방식으로 고정했다. 원래 상위 명단에서 균등 무작위로 제외한 경우의 기댓값, "
        "또는 변동성이 높은 순으로 제외한 경우와 비교한다. 이 비교에서는 차순위 종목 선별 효과가 상쇄된다.", "",
        "| ML4와 비교한 기준 | 수익률 차이 [95% 구간] | 하위 비율 차이 [95% 구간] |",
        "|---|---:|---:|",
        f"| 교체 전 | {change(d, 'delta', d.complete)} | {change(d, 'lower_delta', d.complete)} |",
        f"| 같은 수 무작위 제외 | {change(d, 'selection')} | {change(d, 'selection_lower')} |",
        f"| 같은 수 고변동 종목 제외 | {change(d, 'matched_delta')} | {change(d, 'matched_lower_delta')} |",
    ]


def breakdown(d, market):
    lines = ["| 예측일 시장 | 일수 | 교체 후 수익률 | 수익률 차이 [95% 구간] | 하위 비율 차이 [95% 구간] | 상위 비율 차이 |",
             "|---|---:|---:|---:|---:|---:|"]
    for label, mask in regimes(market):
        s = d[mask]
        lines.append(f"| {label} | {len(s)} | {fmt(s.refill.mean())} | {change(d, 'delta', mask)} | "
                     f"{change(d, 'lower_delta', mask)} | {pp(s.upper_delta.mean())} |")
    lines += ["", "변동성 분류는 추세와 겹친다. 모든 차이는 교체 후에서 교체 전을 뺐다.", "",
              f"- {len(d)}일 중 수익률이 개선된 날은 {(d.delta > 0).sum()}일, 하위 비율이 줄어든 날은 {(d.lower_delta < 0).sum()}일이다.",
              f"- 수익률 개선 폭이 가장 큰 5일을 제외하면 평균 차이는 {pp(d.delta.sort_values().iloc[:-5].mean())}다.",
              "- 시작일을 하루씩 옮겨 5거래일 간격으로 평가한 수익률 차이는 "
              + ", ".join(pp(value) for value in offsets(d.delta)) + "다. 각 시작일 안에서 보유 기간이 겹치지 않는다.",
              "", "| 신호 월 | 일수 | 수익률 변화 | 하위 비율 변화 | 상위 비율 변화 |", "|---|---:|---:|---:|---:|"]
    for month, s in d.groupby(d.index.to_period("M")):
        lines.append(f"| {month} | {len(s)} | {pp(s.delta.mean())} | {pp(s.lower_delta.mean())} | {pp(s.upper_delta.mean())} |")
    return lines


def report(scores, market, manifest):
    prices = pd.read_parquet(DATA / "prices.parquet", columns=["date", "code", "ret"],
                             filters=[("date", "<=", scores.date.max())])
    data = with_volatility(scores, prices)
    results = evaluate_days(data)
    check_reference(scores, results)
    # 단순 필터도 시세 이력이 짧은 종목을 예측 후보에서 없애지 않는다.
    control = evaluate_days(data.drop(columns="vol20").assign(risk=data.vol20.fillna(-1.0)))
    later = {m: d[d.index >= START] for m, d in results.items()}
    past = results["ml3"].loc[lambda d: d.index < START]
    ml3 = later["ml3"]
    lines = ["# 15차 ML4 위험 필터 효과 검증", "",
             f"14차에서 고정한 {len(scores):,}건의 예측과 시장 분류를 사용했다. 두 구간 모두 이미 분석한 과거 자료다. "
             "배포 모델의 실전 성과로 해석할 수 없다. 임계값을 조정하거나 모델을 재학습하지 않았다.", "",
             "## 핵심 결과", "",
             f"- ML3 상위에서 ML4 주의 종목을 차순위로 교체하면 실제 하위 10% 비율이 기존 구간에서 "
             f"{past.lower.mean():.2%}에서 {past.refill_lower.mean():.2%}로, 후속 구간에서 "
             f"{ml3.lower.mean():.2%}에서 {ml3.refill_lower.mean():.2%}로 줄었다. "
             f"후속 구간의 실제 상위 10% 비율도 {ml3.upper.mean():.2%}에서 {ml3.refill_upper.mean():.2%}로 줄었다.",
             f"- 후속 ML3의 비용 후 5거래일 평균 수익률은 {fmt(ml3.before.mean())}에서 {fmt(ml3.refill.mean())}로 바뀌었다. "
             f"원래 명단 대비 차이는 {change(ml3, 'delta')}다. "
             f"모두 채점된 {ml3.complete.sum()}일에 교체 규모와 편입 종목을 고정하고 제외 종목만 무작위로 고르는 경우와의 차이는 "
             f"{change(ml3, 'selection')}다. 이 비교의 수익률 차이는 95% 구간에 0을 포함한다.",
             f"- 후속 구간에서 ML4가 제외한 건수는 ML1 {later['ml1'].removed.sum()}건, ML2 {later['base'].removed.sum()}건, "
             f"ML1·2 평균 {later['ens'].removed.sum()}건, ML3 {ml3.removed.sum():,}건이다. "
             "ML3의 위험 경고를 우선 검증하고 모든 모델에 일괄 적용하는 판단은 보류한다.", "",
             "## 읽는 법", "",
             "- 각 모델의 상위 10%와 ML4의 하위 분류 점수가 높은 10%를 따로 정한다. "
             "인원은 내림하고 동점은 종목코드 순이다. ML4가 상위와 주의에 모두 들어도 주의를 적용한다. "
             "ML1·2 평균은 두 모델의 당일 백분위 순위를 평균한 비교용 명단이다.",
             "- 현금 방식은 제외한 종목의 원래 비중을 수익과 비용이 0인 현금으로 둔다. "
             "교체 방식은 ML4 주의에 해당하지 않는 같은 모델의 차순위로 원래 종목 수를 유지한다.",
             f"- 수익률은 다음 거래일 시가부터 5거래일째 종가까지 매수한 종목에서 왕복 비용 {COST:.2%}p를 차감한 값이다. "
             "대상 평균을 빼지 않았다. 종목은 동일 비중이고 신호일별 수익률을 단순 평균했다. 연속된 보유 기간이 겹쳐 누적 수익률로 볼 수 없다.",
             "- 실제 상위·하위는 그날 결과를 확인할 수 있는 전체 후보 양 끝 10%다. 하위 비율 감소는 위험 회피, 상위 비율 감소는 기회 손실로 해석한다. "
             "명단은 정답 확인 전에 고정한다. 미채점 종목은 대체하지 않고 해당 주식 명단에서 평균을 낼 때 제외한다. 현금 비중은 유지한다.",
             "- 차이는 같은 날짜끼리 계산한다. 변동이 없던 날도 0으로 포함한다. 95% 구간은 5거래일씩 연속해서 2,000회 재표집했다. "
             "시드 7을 쓰고 해당 시장 밖의 날짜는 빈칸으로 남긴다. 변경일이 10일 미만이면 구간을 표시하지 않는다. "
             "여러 조건을 살펴본 탐색 결과로, 종목 반복과 표본 선택의 영향이 남아 있다.", ""]
    for name, period in [("후속", market[market.index >= START]), ("기존", market[market.index < START])]:
        dates = period.index
        part = {m: d.loc[dates] for m, d in results.items()}
        lines += [f"## {name} {len(dates)}거래일 · {dates.min():%Y-%m-%d} ~ {dates.max():%Y-%m-%d}", "",
                  *overview(part), "", f"### {name} ML3의 시장별 교체 효과", "", *breakdown(part["ml3"], period),
                  "", "### ML3의 현금 비중과 손실이 컸던 날", "",
                  *controls(part["ml3"], control["ml3"].loc[dates]), "",
                  "### 채점 누락 확인", "",
                  "| 명단 | 기존 미채점 | 제외 중 미채점 | 새로 편입 중 미채점 | 교체 후 미채점 |",
                  "|---|---:|---:|---:|---:|"]
        for key, label in MODELS.items():
            d = part[key]
            lines.append(f"| {label} | {(d.k - d.observed).sum()} | {(d.removed - d.scored_removed).sum()} | "
                         f"{(d.removed - d.scored_added).sum()} | {(d.k - d.scored_fill).sum()} |")
        lines.append("")
    lines += ["## 재현", "",
              "- 원 명단의 채점 수·수익률·상하위 비율을 14차와 대조했다. ML3와 ML4 주의가 겹친 종목의 일별 건수와 수익률은 앱의 판단 함수로도 확인했다.",
              f"- 변동성 관측치가 부족한 후보는 {data.vol20.isna().sum():,}건이다.",
              f"- 예측 파일 SHA-256 `{manifest['sha256']['regime_replay/predictions.parquet']}`",
              "- [14차 준비 절차](../README.md)를 마친 뒤 저장소 루트에서 `python ml/exp15_risk_filter.py`를 실행한다."]
    return "\n".join(lines) + "\n"


def main():
    _, scores, market, manifest = load()
    text = report(scores, market, manifest)
    (ROOT / "reports/15_risk_filter.md").write_text(text, encoding="utf-8")
    print(text.split("### 후속 ML3")[0])


if __name__ == "__main__":
    main()
