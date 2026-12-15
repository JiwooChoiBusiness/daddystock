"""16차. 과거에 확정된 성적만으로 당일 시장별 순위 가중치를 결정한다."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib

import numpy as np
import pandas as pd

from common import COST, ROOT
from exp13_cross import paired_interval
from exp14_regimes import OUT, START, fmt, load, offsets, rate, regimes
from exp15_risk_filter import INPUTS, outcomes, plans

WINDOW = 60
PRIOR = 20
SIGNALS = ("ml1", "base", "ml3")
STRATEGIES = {
    "ml1": "ML1", "base": "ML2 기본형", "ml3": "ML3",
    "fixed2": "1·2 균등", "recent2": "1·2 최근", "trend2": "1·2 추세", "market2": "1·2 시장",
    "fixed3": "1·2·3 균등", "recent3": "1·2·3 최근", "trend3": "1·2·3 추세", "market3": "1·2·3 시장",
    "soft2": "1·2 시장 + 감점", "hard2": "1·2 시장 + 제외",
    "soft3": "1·2·3 시장 + 감점", "hard3": "1·2·3 시장 + 제외",
    "ml3soft": "ML3 + 감점", "ml3hard": "ML3 + 제외",
}


@dataclass(frozen=True)
class Result:
    date: pd.Timestamp
    end: pd.Timestamp
    fold: int
    trend: str
    high_vol: bool
    net: tuple[float, float, float]


def points(net):
    """같은 날의 모델별 상위 명단을 둘씩 비교한다. 날짜당 총 1점, 동점은 분할한다."""
    if net.ndim != 2 or net.shape[1] not in (2, 3) or not np.isfinite(net).all():
        raise ValueError("확정 성적 누락")
    count = net.shape[1]
    a, b = np.triu_indices(count, 1)
    gaps = net[:, a] - net[:, b]
    win = np.where(np.abs(gaps) <= 1e-12, 0.5, gaps > 0)
    result = np.zeros_like(net, dtype=float)
    for j, (left, right) in enumerate(zip(a, b)):
        result[:, left] += win[:, j]
        result[:, right] += 1 - win[:, j]
    return result / len(a)


def weights(history, date, fold, trend, high_vol, window=WINDOW, prior=PRIOR):
    """입력은 신호일 순이다. 당일 마감에 확정되는 값도 다음 거래일부터 반영한다."""
    if window <= 0 or prior <= 0:
        raise ValueError("가중치 기간 오류")
    past = [r for r in history if r.fold == fold and r.date < r.end < date][-window:]
    t = np.array([r.trend == trend for r in past], dtype=bool)
    v = np.array([r.high_vol == high_vol for r in past], dtype=bool)
    info = dict(date=date, fold=fold, trend=trend, highVol=high_vol, history=len(past),
                sameTrend=int(t.sum()), sameVol=int(v.sum()), lastEnd=max((r.end for r in past), default=pd.NaT))
    out = {}
    for size in (2, 3):
        equal = np.full(size, 1 / size)
        if not past:
            recent = by_trend = by_vol = equal
        else:
            daily = points(np.array([r.net[:size] for r in past]))
            share = daily.mean(axis=0)
            # 기본값은 균등 비중에 20일의 무게를 준다. 시장별 자료도 표본 수에 따라 전체 쪽으로 조정한다.
            confidence = len(past) / (len(past) + prior)
            recent = equal + confidence * (share - equal)

            def conditional(mask):
                if not mask.any():
                    return recent
                local = daily[mask].mean(axis=0)
                return recent + confidence * mask.sum() / (mask.sum() + prior) * (local - share)

            by_trend, by_vol = conditional(t), conditional(v)
        for key, w in (("fixed", equal), ("recent", recent), ("trend", by_trend), ("market", (by_trend + by_vol) / 2)):
            name = key + str(size)
            out[name] = w
            info.update({f"{name}_ml{i + 1}": x for i, x in enumerate(w)})
    return out, info


def choose(signals, mixes):
    """당일 점수로 먼저 명단을 확정한다. 동점에는 평균 백분위, 최종 순위 동점에는 코드 순을 쓴다."""
    if (not signals.index.is_unique or not signals.index.is_monotonic_increasing or len(signals) < 50
            or not np.isfinite(signals[INPUTS]).all().all()):
        raise ValueError("신호일 후보·점수·종목 순서 오류")
    n = len(signals)
    k = n // 10
    pct = signals[list(SIGNALS)].rank(pct=True).to_numpy()
    risk = signals.risk.rank(method="first", ascending=False).to_numpy()
    penalty = np.where(risk <= n // 20, 0.10, np.where(risk <= k, 0.05, 0.0))
    pick = {}

    def select(key, score):
        pick[key] = np.argsort(-score, kind="stable")[:k]
        if key in ("ml3", "market2", "market3"):
            soft, hard = ("ml3soft", "ml3hard") if key == "ml3" else ("soft" + key[-1], "hard" + key[-1])
            pick[soft] = np.argsort(-(score - penalty), kind="stable")[:k]
            pick[hard] = np.argsort(-np.where(risk <= k, -np.inf, score), kind="stable")[:k]

    for col, key in enumerate(SIGNALS):
        select(key, pct[:, col])
    for key, w in mixes.items():
        if (w.shape != (int(key[-1]),) or not np.isfinite(w).all()
                or (w < 0).any() or abs(w.sum() - 1) > 1e-12):
            raise ValueError("유효하지 않은 가중치")
        combined = (pct[:, :len(w)] * w).sum(axis=1)
        select(key, combined)
    return pick


def measure(facts, selected, mean):
    raw = facts[selected]
    seen = raw[np.isfinite(raw[:, 0])]
    if not len(seen):
        raise ValueError("채점 결과 누락")
    net, lower, upper = seen.mean(axis=0)
    return dict(net=net, excess=net - mean, lower=lower, upper=upper, n=len(seen), selected=len(raw))


def simulate(scores, market, window=WINDOW, prior=PRIOR, check=False):
    """기준일별로 가중치와 명단을 먼저 고정한다. 정답은 그 뒤에만 읽는다."""
    if (market.index.has_duplicates or not market.index.equals(pd.DatetimeIndex(sorted(scores.date.unique())))
            or not market.trend.isin(["up", "flat", "down"]).all() or not pd.api.types.is_bool_dtype(market.highVol)
            or market.highVol.isna().any()):
        raise ValueError("시장 정보 누락 또는 날짜 오류")
    history, trace = [], []
    rows = {key: [] for key in STRATEGIES}
    for date, part in scores.groupby("date", sort=True):
        day = part.set_index("code").sort_index()
        fold, end = day.fold.iloc[0], day.fwd_end_5.iloc[0]
        if (not day.fold.eq(fold).all() or not day.fwd_end_5.eq(end).all() or not date < end
                or not (day.labelsThrough < date).all()):
            raise ValueError("모델 분할 또는 라벨 경계 오류")
        trend, high_vol = market.loc[date, ["trend", "highVol"]]
        mixes, info = weights(history, date, fold, trend, high_vol, window, prior)
        trace.append(info)
        signals = day[INPUTS]
        picks = choose(signals, mixes)
        if check:
            reference = plans(signals)
            for key in (*SIGNALS, "ens"):
                np.testing.assert_array_equal(picks["fixed2" if key == "ens" else key], reference[key].original)
            origin = reference["ml3"]
            np.testing.assert_array_equal(picks["ml3hard"], np.r_[origin.kept, origin.added])
        facts, mean = outcomes(day.fwd_5), day.fwd_5.mean()
        for key in STRATEGIES:
            stats = measure(facts, picks[key], mean)
            if key == "market2":
                for ref in ("fixed2", "recent2"):
                    stats[ref] = len(np.setdiff1d(picks[key], picks[ref], assume_unique=True))
            rows[key].append(dict(date=date, **stats))
        history.append(Result(date, end, fold, trend, high_vol, tuple(rows[m][-1]["net"] for m in SIGNALS)))
    return {k: pd.DataFrame(v).set_index("date") for k, v in rows.items()}, pd.DataFrame(trace).set_index("date")


def pp(value):
    return fmt(value, "%p")


def estimate(values, block=5):
    if (values.abs() > 1e-12).sum() < 10:
        return pp(values.mean()) + " (차이 있는 날 부족)"
    limits = paired_interval(values, block)
    if limits is None:
        return pp(values.mean()) + " (표본 부족)"
    return f"{pp(values.mean())} [{limits[0] * 100:+.3f}, {limits[1] * 100:+.3f}]%p"


def difference(d, a, b):
    return d[a].net - d[b].net


def performance(d):
    lines = ["| 명단 | 채점 / 선정 | 비용 후 수익률 | 비용 후 초과 | 실제 상위 | 실제 하위 | 성적이 낮았던 10% 날짜 평균 |",
             "|---|---:|---:|---:|---:|---:|---:|"]
    for key, title in STRATEGIES.items():
        x = d[key]
        worst = x.net.nsmallest(len(x) // 10).mean()
        lines.append(f"| {title} | {x.n.sum():,} / {x.selected.sum():,} | {fmt(x.net.mean())} | {pp(x.excess.mean())} | "
                     f"{rate(x.upper.mean())} | {rate(x.lower.mean())} | {fmt(worst)} |")
    return lines


def comparisons(d):
    pairs = [("market2", "fixed2"), ("market2", "recent2"), ("market2", "trend2"), ("market2", "base"),
             ("market3", "fixed3"), ("market3", "recent3"), ("market3", "market2"),
             ("soft2", "market2"), ("hard2", "market2"), ("soft3", "market3"), ("hard3", "market3"),
             ("ml3soft", "ml3"), ("ml3hard", "ml3")]
    lines = ["| 비교 | 기준 | 수익률 차이 [95% 구간] | 앞선 날 / 같았던 날 | 실제 하위 비율 차이 |",
             "|---|---|---:|---:|---:|"]
    for a, b in pairs:
        diff = difference(d, a, b)
        lines.append(f"| {STRATEGIES[a]} | {STRATEGIES[b]} | {estimate(diff)} | "
                     f"{(diff > 1e-12).sum()} / {(diff.abs() <= 1e-12).sum()} | {pp((d[a].lower - d[b].lower).mean())} |")
    return lines


def by_market(d, w, market):
    lines = ["| 예측일 시장 | 일수 | ML1 / ML2 평균 비중 | 비용 후 수익률 | 균등 대비 [95% 구간] | 최근 대비 [95% 구간] |",
             "|---|---:|---:|---:|---:|---:|"]
    for label, mask in regimes(market):
        mix = w[mask]
        gap = difference(d, "market2", "fixed2").where(mask)
        net = d["market2"].net[mask]
        lines.append(f"| {label} | {len(mix)} | {rate(mix.market2_ml1.mean())} / {rate(mix.market2_ml2.mean())} | "
                     f"{fmt(net.mean())} | {estimate(gap)} | {estimate(difference(d, 'market2', 'recent2').where(mask))} |")
    lines += ["", "세 모델을 섞으면 다음과 같이 달라진다. 평균 비중은 해당 기간에 실제로 사용한 일별 비중의 평균이다.", "",
              "| 예측일 시장 | ML1 / ML2 / ML3 평균 비중 | 비용 후 수익률 | 세 모델 균등 대비 | 1·2 시장 대비 |",
              "|---|---:|---:|---:|---:|"]
    for label, mask in regimes(market):
        mix = w[mask]
        parts = " / ".join(rate(mix[f"market3_ml{j}"].mean()) for j in range(1, 4))
        lines.append(f"| {label} | {parts} | {fmt(d['market3'].net[mask].mean())} | "
                     f"{pp(difference(d, 'market3', 'fixed3')[mask].mean())} | "
                     f"{pp(difference(d, 'market3', 'market2')[mask].mean())} |")
    return lines


def sensitivity(d, variants):
    lines = ["기간 외의 조건은 모두 같다. 30일과 90일은 첫 계산 후 결과가 특정 기간에만 의존하는지 확인하기 위해 추가했다.", "",
             "| 최근 성적 수 | 시장 - 균등 [95% 구간] | 시장 - 최근 [95% 구간] | 시장 - 균등 중 개선폭 상위 5일 제외 |",
             "|---|---:|---:|---:|"]
    for window, series in sorted(variants.items()):
        diff = difference(series, "market2", "fixed2").loc[START:]
        recent = difference(series, "market2", "recent2").loc[START:]
        lines.append(f"| 최대 {window}일 | {estimate(diff)} | {estimate(recent)} | {pp(diff.sort_values().iloc[:-5].mean())} |")
    diff = difference(d, "market2", "fixed2")
    complete = (d["market2"].n == d["market2"].selected) & (d["fixed2"].n == d["fixed2"].selected)
    lines += ["", "기본 60일 조건에서 두 모델의 시장 방식과 균등 방식을 추가 비교했다.", "",
              f"- 기존 5일 대신 연속 10일씩 재표집한 차이는 {estimate(diff, block=10)}다.",
              f"- 두 명단 모두 채점 누락이 없는 {complete.sum()}일에 한정한 차이는 {estimate(diff.where(complete))}다.",
              "- 시작일을 하루씩 옮기면서 5거래일마다 채점한 차이는 " + ", ".join(pp(v) for v in offsets(diff))
              + "다. 각 시작일 안에서는 보유 기간이 겹치지 않는다.", "",
              "| 신호 월 | 일수 | 균등 | 최근 | 시장 | 시장 - 균등 | 시장 - 최근 |",
              "|---|---:|---:|---:|---:|---:|---:|"]
    for month, gap in diff.groupby(diff.index.to_period("M")):
        days = gap.index
        a, b, c = (d[k].net.loc[days].mean() for k in ("fixed2", "recent2", "market2"))
        lines.append(f"| {month} | {len(days)} | {fmt(a)} | {fmt(b)} | {fmt(c)} | {pp(gap.mean())} | {pp(c-b)} |")
    return lines


def report(variants, trace, market, manifest, trace_hash):
    result = variants[WINDOW]
    later = market.loc[START:]
    d = {k: frame.loc[later.index] for k, frame in result.items()}
    w = trace.loc[later.index]
    s = d["market2"]
    primary = difference(d, "market2", "fixed2")
    recent = difference(d, "market2", "recent2")
    lines = ["# 16차 시장별 동적 가중치 검증", "",
             "## 결론", "",
             f"후속 {len(s)}일에서 ML1·2의 비용 후 5거래일 평균 수익률은 균등 {fmt(d['fixed2'].net.mean())}, "
             f"시장 {fmt(s.net.mean())}였다. 같은 날의 차이는 {estimate(primary)}다. "
             f"시장 구분 없이 최근 성적만 반영한 방식과의 차이는 {estimate(recent)}다. "
             "두 비교 모두 95% 구간에 0이 포함돼 시장별 비중을 운영에 적용할 근거가 부족하다. "
             "비교 기준인 ML1·2 균등 방식은 연구용이다. 현재 공개 등급은 ML1을 사용한다.", "",
             f"- 시장 방식은 균등 대비 {(s.fixed2 > 0).sum()}일에 {s.fixed2.sum():,}/{s.selected.sum():,}개 자리를 바꿨다. "
             f"최근 방식 대비 {(s.recent2 > 0).sum()}일에 {s.recent2.sum():,}개를 바꿨다. 같은 날짜의 명단 차이로, 실제 매매 회전율과 다르다.",
             f"- 시장 방식의 ML2 비중은 {rate(w.market2_ml2.min())} ~ {rate(w.market2_ml2.max())}였고 평균은 {rate(w.market2_ml2.mean())}다.",
             f"- ML3를 포함한 시장 방식과 세 모델 균등 방식의 차이는 {estimate(difference(d, 'market3', 'fixed3'))}다. "
             f"두 모델 시장 방식에 ML3를 추가한 차이는 {estimate(difference(d, 'market3', 'market2'))}다.",
             "- 14·15차에서 확인한 구간을 다시 사용했다. 각 예측에서 미래 결과는 차단했지만, 실험 설계자가 이미 본 자료라는 한계가 있다. "
             "성과는 과거 분할의 모델에 해당하며 새 독립 표본이나 현재 배포 모델의 실전 성과로 해석할 수 없다.", "",
             "## 적용 규칙", "",
             "1. ML1, ML2 기본형, ML3의 당일 점수를 각각 백분위로 바꾼다. 동점은 평균 백분위이며 최종 동점은 코드 순이다. "
             "합산 점수가 높은 10%를 내림해 선정한다. ML4는 주의 신호로 쓴다.",
             f"2. 균등은 두 모델 50%씩 또는 세 모델 1/3씩이다. 최근은 같은 분할에서 예측일 전날까지 결과가 확정된 최근 최대 {WINDOW}개 신호일을 쓴다. "
             "각 모델의 상위 10% 성적을 날마다 둘씩 비교해 이긴 모델에 1점, 동점은 반 점씩 준 뒤 날짜당 총 1점으로 환산한다. 수익 차이의 크기는 쓰지 않는다.",
             f"3. 최근 비중은 이 점수의 평균에 균등 비중 {PRIOR}일분을 더해 평균한다. 이력이 없으면 균등으로 시작한다. "
             "분할이 바뀌면 초기화한다. 후속 첫날은 두 번째 분할의 기존 확정 신호 30일을 사용한다.",
             "4. 추세 방식은 상승·횡보·하락 중 당일과 같은 추세의 점수를 반영한다. 변동성 방식도 같은 방법으로 계산한다. "
             "시장 방식은 두 조건별 비중을 절반씩 섞는다. 두 조건이 동시에 맞는 날짜는 양쪽 평균에 들어간다.",
             "   - 전체 사용일 n, 조건 일치일 m, 최근 점수 평균 A, 일치일 점수 평균 B로 둔다.",
             "   - 조건별 비중 = 최근 비중 + n/(n+20) × m/(m+20) × (B - A). 일치일이 없으면 최근 비중을 사용한다.",
             "   - 시장은 [14차](14_regimes.md)와 동일하다. 예측일 종가까지 20일 누적 등락이 ±3%를 벗어나면 상승 또는 하락이다. "
             "20일 변동성이 직전 100개 값의 75% 분위수를 넘으면 고변동이다. 변동성과 추세는 겹친다.",
             "5. 감점은 ML4 하위 분류 점수 상위 5%에 합산 백분위 10점, 다음 5%에 5점을 빼고 순위를 다시 매긴다. "
             "제외는 위험 순위 상위 10%를 빼고 차순위로 보충한다. 두 방식 모두 같은 수를 고른다.",
             f"6. 수익률은 다음 거래일 시가부터 5거래일째 종가까지 왕복 {COST:.2%}p를 뺀 값이다. 초과는 이 값에서 채점 가능한 전체 종목의 비용 전 평균을 뺀다. "
             "명단을 먼저 정하고 미채점 종목은 바꾸지 않는다. 실제 상·하위는 확인된 전체 종목 중 양 끝 10%다. "
             "날짜별 평균을 동일 가중하며 보유 기간이 겹치므로 누적 수익률로 해석하지 않는다.",
             "7. 비교는 같은 날 두 방식의 차이다. 95% 구간은 시드 7, 연속 5거래일 묶음, 2,000회 재표집으로 구했다. "
             "시장별 계산은 다른 시장의 날짜를 빈칸으로 유지했다. 두 수익률이 달랐던 날짜가 10일 미만이면 구간을 생략했다. "
             "주 비교는 ML1·2 시장 방식과 균등 방식이다. 다른 비교는 탐색 결과이며 다중 비교를 보정하지 않았다.", ""]
    for title, part in [("후속", later), ("기존", market[market.index < START])]:
        dates = part.index
        sub = {k: v.loc[dates] for k, v in result.items()}
        lines += [f"## {title} {len(part)}거래일 · {dates.min():%Y-%m-%d} ~ {dates.max():%Y-%m-%d}", "",
                  "### 시장별 평균 비중과 효과", "", *by_market(sub, trace.loc[dates], part), "",
                  "### 방식별 성과", "", *performance(sub), "",
                  "### 같은 날짜의 성과 차이", "", *comparisons(sub), ""]
    lines += ["## 후속 구간에서 조건을 바꾼 결과", "", *sensitivity(d, variants), "",
              "## 재현 기록", "",
              "- 모든 신호일의 ML1·2·3 단독 명단, ML1·2 균등 명단, ML3에 ML4 주의를 적용해 제외한 명단을 [15차](15_risk_filter.md)와 대조했다.",
              "- 날짜별 분할, 시장, 과거 표본 수, 마지막 정답 확정일과 사용 비중은 로컬 `ml/data/regime_replay/weights.csv`에 저장한다. "
              "저장소 루트에서 `python ml/exp16_weights.py`로 생성한다.",
              f"- 예측 파일 SHA-256 `{manifest['sha256']['regime_replay/predictions.parquet']}`",
              f"- 비중 파일 SHA-256 `{trace_hash}`"]
    return "\n".join(lines) + "\n"


def main():
    _, scores, market, manifest = load()
    result, trace = simulate(scores, market, check=True)
    variants = {WINDOW: result}
    for window in (30, 90):
        variants[window], _ = simulate(scores, market, window=window)
    csv = trace.to_csv(float_format="%.12f", date_format="%Y-%m-%d", lineterminator="\n").encode()
    text = report(variants, trace, market, manifest, hashlib.sha256(csv).hexdigest())
    (OUT / "weights.csv").write_bytes(csv)
    (ROOT / "reports/16_weights.md").write_text(text, encoding="utf-8")
    print(text.split("## 적용 규칙")[0])


if __name__ == "__main__":
    main()
