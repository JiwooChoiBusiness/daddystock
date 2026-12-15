"""14차. 13차 규칙의 재현과 고정 모델의 후속 성과를 시장별로 분리해 검증한다."""
from __future__ import annotations

import hashlib
import json

import numpy as np
import pandas as pd

from common import COST, DATA, LOCKBOX_FIXED, ROOT
from exp13_cross import SCORES, paired_interval, replay, report as original_report
from market_regime import classify, market_returns

OUT = DATA / "regime_replay"
START = pd.Timestamp(LOCKBOX_FIXED)
END = pd.Timestamp("2026-11-27")
MODELS = {"ml1": "ML1", "base": "ML2 기본형", "ml3": "ML3", "ml4": "ML4"}
KEYS = ["date", "code"]


def check_calendar(scores, calendar):
    if (scores.duplicated(KEYS).any() or not np.isfinite(scores[SCORES + ["middle"]]).all().all()
            or not ((scores.labelsThrough < scores.cutoff) & (scores.cutoff <= scores.date)).all()):
        raise ValueError("중복·미확정 학습 정답 또는 예측 오류")
    actual = scores.date.map(pd.Series(calendar, index=calendar).shift(-5))
    if not actual.eq(scores.fwd_end_5).all():
        raise ValueError("5거래일 정답 경계 불일치")
    earlier = scores.date < START
    future = scores[~earlier]
    expected = calendar[(calendar >= START) & (calendar <= END)][:-5]
    if (scores.loc[earlier, "fwd_end_5"].max() >= START or not future.fold.eq(2).all()
            or not pd.DatetimeIndex(future.date.unique()).equals(expected)):
        raise ValueError("후속 평가 날짜 누락 또는 연구 기간 중복")
    xs = scores.fwd_5 - scores.groupby("date").fwd_5.transform("mean")
    np.testing.assert_allclose(xs, scores.xs_5, atol=1e-12, rtol=0)


def load():
    manifest = json.loads((OUT / "manifest.json").read_text(encoding="utf-8"))
    files = ["prices.parquet", "flows.parquet", "tail_research.parquet", "regime_replay/predictions.parquet",
             "ml2_research/fold1/base/ml2.json", "ml2_research/fold2/base/ml2.json"]
    for name in files:
        with (DATA / name).open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != manifest["sha256"][name]:
                raise ValueError("복원 이후 변경된 파일 " + name)
    p = pd.read_parquet(DATA / files[0], columns=["date", "code", "name", "market", "ret", "suspended", "value"],
                        filters=[("date", "<=", END)])
    scores = pd.read_parquet(OUT / "predictions.parquet").sort_values(KEYS).reset_index(drop=True)
    old = pd.read_parquet(DATA / files[2]).sort_values(KEYS).reset_index(drop=True)
    ref = scores[scores.date < START]
    cols = KEYS + ["fold", "fwd_5", "fwd_end_5", "xs_5"]
    pd.testing.assert_frame_equal(old[cols], ref[cols], check_exact=True)
    for info in manifest["folds"]:
        part = scores[scores.fold == info["fold"]]
        if (not part.labelsThrough.eq(pd.Timestamp(info["labelsThrough"])).all()
                or not part.cutoff.eq(pd.Timestamp(info["cutoff"])).all()):
            raise ValueError("복원 기록과 경계 불일치")
    r = market_returns(p)
    check_calendar(scores, r.index)
    market = classify(r).loc[scores.date.unique()]
    return old, scores, market, manifest


def selections(data):
    if not pd.MultiIndex.from_frame(data[KEYS]).is_monotonic_increasing:
        raise ValueError("종목코드 순서 오류")
    group = data.groupby("date")
    ranks = group[SCORES].rank(method="first", ascending=False)
    n = group.code.transform("size")
    k = n // 10
    top = {m: ranks[m] <= k for m in MODELS}
    low = {m: (ranks.risk <= k if m == "ml4" else ranks[m] > n - k) for m in MODELS}
    top["supported"] = top["ml3"] & (top["ml1"] | top["base"]) & ~pd.DataFrame(low).any(axis=1)
    top["flagged"] = top["ml3"] & low["ml4"]
    return top, low


def grade(data, result):
    """앱과 별도로 순위를 계산해 ML3 세 명단의 일별 건수와 실제 결과를 대조한다."""
    top, low = selections(data)
    group = data.groupby("date").fwd_5
    n = group.transform("count")
    pos = group.rank(ascending=False, method="first")
    observed = data.fwd_5.notna()
    facts = pd.DataFrame(dict(xs=data.xs_5, absolute=data.fwd_5 - COST,
                              upper=pos <= n // 10, lower=pos > n - n // 10))
    days = pd.DatetimeIndex(data.date.unique())
    daily = {}
    for m, mask in top.items():
        chosen = facts[mask & observed].groupby(data.date)
        stats = chosen.mean().reindex(days)
        stats["n"] = chosen.size().reindex(days, fill_value=0)
        stats["selected"] = mask.groupby(data.date).sum()
        stats["net"] = stats["xs"] - COST
        if m in low:
            stats["warning"] = facts.lower[low[m] & observed].groupby(data.date).mean()
        daily[m] = stats
    for date, day in zip(days, result["days"], strict=True):
        if pd.Timestamp(day["date"]) != date:
            raise ValueError("채점 날짜 불일치")
        for key, model in [("ml3All", "ml3"), ("supported", "supported"), ("flagged", "flagged")]:
            js = day["groups"].get(key, {})
            row = daily[model].loc[date]
            if (js.get("n", 0), js.get("selected", 0)) != (row.n, row.selected):
                raise ValueError("앱과 명단 수 불일치")
            if row.n:
                np.testing.assert_allclose([row["xs"], row.upper, row.lower],
                                           [js[k] / row.n for k in ("sum", "upper", "lower")],
                                           atol=1e-12, rtol=0)
    return daily, data.loc[top["supported"] & observed, KEYS + ["xs_5"]]


def regimes(market):
    yield "전체", pd.Series(True, index=market.index)
    for key, title in [("up", "상승"), ("flat", "횡보"), ("down", "하락")]:
        yield title, market.trend == key
    yield "고변동", market.highVol
    yield "일반 변동", ~market.highVol


def fmt(value, unit="%"):
    return "-" if pd.isna(value) else f"{value * 100:+.3f}{unit}"


def rate(value):
    return "-" if pd.isna(value) else f"{value:.1%}"


def interval(values, unit="%"):
    ci = paired_interval(values)
    return "표본 부족" if ci is None else f"[{ci[0] * 100:+.2f}, {ci[1] * 100:+.2f}]{unit}"


def paired(daily, key, days):
    return daily[key].net.loc[days] - daily["ml3"].net.loc[days]


def offsets(values):
    # 빈 날짜를 먼저 제거하면 5거래일 간격이 달라진다.
    return [values.iloc[i::5].mean() for i in range(5)]


def model_table(daily, market):
    lines = ["| 시장 | 모델 | 일수 | 채점 / 선정 | 비용 후 수익률 | 비용 후 초과 | 초과 95% 구간 | 초과 양수일 | 상위 적중 | 하위 혼입 | 주의 적중 |",
             "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for title, mask in regimes(market):
        for m, name in MODELS.items():
            days = daily[m].loc[market.index]
            s = days[mask]
            values = s.net.dropna()
            lines.append(f"| {title} | {name} | {len(values)} | {s.n.sum():,} / {s.selected.sum():,} | "
                         f"{fmt(s.absolute.mean())} | {fmt(values.mean(), '%p')} | {interval(days.net.where(mask), '%p')} | {rate((values > 0).mean())} | "
                         f"{rate(s.upper.mean())} | {rate(s.lower.mean())} | {rate(s.warning.mean())} |")
    return lines


def paired_table(daily, market):
    lines = ["| 시장 | ML2 - ML1 초과수익 | 95% 구간 | ML4 - ML1 주의 적중 | 95% 구간 | 추가 동의 - ML2 초과수익 | 95% 구간 |",
             "|---|---:|---:|---:|---:|---:|---:|"]
    for title, mask in regimes(market):
        cells = [title]
        for a, b, metric in [("base", "ml1", "net"), ("ml4", "ml1", "warning"), ("supported", "base", "net")]:
            gap = (daily[a][metric] - daily[b][metric]).loc[market.index].where(mask)
            cells += [fmt(gap.mean(), "%p"), interval(gap, "%p")]
        lines.append("| " + " | ".join(cells) + " |")
    return lines


def comparison_table(daily, market):
    lines = ["| 시장 | 명단 | 채점일 / 시장일 | 채점 / 선정 | 비용 후 초과 | 하위 혼입 | ML3 대비 | 차이 95% 구간 |",
             "|---|---|---:|---:|---:|---:|---:|---:|"]
    for title, mask in regimes(market):
        for key, name in [("supported", "추가 동의"), ("flagged", "ML4 주의")]:
            s = daily[key].loc[market.index][mask]
            diff = paired(daily, key, market.index).where(mask)
            lines.append(f"| {title} | {name} | {diff.count()} / {mask.sum()} | {s.n.sum():,} / {s.selected.sum():,} | "
                         f"{fmt(s.net.mean(), '%p')} | {rate(s.lower.mean())} | {fmt(diff.mean(), '%p')} | {interval(diff, '%p')} |")
    return lines


def stability(daily, picks, market):
    days = market.index
    all_picks = picks[picks.date.isin(days)]
    net = daily["supported"].net.loc[days]
    diff = paired(daily, "supported", days)
    omit = []
    for code in all_picks.code.unique():
        other = all_picks[all_picks.code != code].groupby("date").xs_5.mean() - COST
        omit.append((other - daily["ml3"].net.loc[days]).mean())
    lines = [f"추가 동의 명단에서 결과가 확인된 {len(all_picks):,}건은 {all_picks.code.nunique()}종목이다. "
             f"채점일당 중앙값은 {all_picks.groupby('date').size().median():g}건이다. "
             f"비용 후 수익률은 {fmt(daily['supported'].absolute.loc[days].mean())}다. "
             f"비용 후 초과수익은 평균 {fmt(net.mean(), '%p')}, 95% 구간 {interval(net, '%p')}, 중앙값 {fmt(net.median(), '%p')}다.", "",
             "| 같은 날짜 비교 대상 | 비교일 | 추가 동의가 앞선 날 | 평균 차이 | 차이 95% 구간 |",
             "|---|---:|---:|---:|---:|"]
    for key, name in MODELS.items():
        gap = net - daily[key].net.loc[days]
        lines.append(f"| {name} 상위 전체 | {gap.count()} | {(gap > 0).sum()} | {fmt(gap.mean(), '%p')} | {interval(gap, '%p')} |")
    lines += ["", "ML3 상위 전체와의 차이에 대해 다음 조건을 각각 확인했다.", "",
              f"- 가장 유리한 5일을 제외한 평균 차이는 {fmt(diff.dropna().sort_values().iloc[:-5].mean(), '%p')}다.",
              f"- 한 종목씩 추가 동의 명단에서 제외한 평균 차이는 {fmt(min(omit), '%p')} ~ {fmt(max(omit), '%p')}다. "
              "ML3 전체 명단은 고정하고 비교할 수 없게 된 날짜는 제외했다.",
              "- 시작일을 하루씩 바꿔 5거래일마다 한 번씩만 평가한 평균 차이는 "
              + ", ".join(fmt(v, "%p") for v in offsets(diff)) + "다. 각 시작일 안에서 보유 기간이 겹치지 않는다.",
              "", "| 신호 월 | 채점일 | 추가 동의 초과 | 같은 날 ML3 초과 | 차이 |", "|---|---:|---:|---:|---:|"]
    for period, v in diff.groupby(days.to_period("M")):
        dates = v.dropna().index
        lines.append(f"| {period} | {len(dates)} | {fmt(net.loc[dates].mean(), '%p')} | "
                     f"{fmt(daily['ml3'].net.loc[dates].mean(), '%p')} | {fmt(v.mean(), '%p')} |")
    return lines


def consensus_table(result, market):
    rows = []
    for day in result["days"]:
        for group in ("upper", "lower", "conflict", "both"):
            s = day["groups"].get(group, {})
            if s.get("n"):
                rows.append((pd.Timestamp(day["date"]), group, s["n"], s["sum"] / s["n"] - COST, s["lower"] / s["n"]))
    frame = pd.DataFrame(rows, columns=["date", "group", "n", "net", "lower"])
    lines = ["| 시장 | 종합 판단 | 일수 | 채점 | 비용 후 초과 | 실제 하위 |", "|---|---|---:|---:|---:|---:|"]
    for title, mask in regimes(market):
        part = frame[frame.date.isin(market.index[mask])]
        for key, name in [("upper", "상위 일치"), ("lower", "주의 일치"), ("conflict", "충돌"), ("both", "ML4 양쪽")]:
            s = part[part.group == key]
            lines.append(f"| {title} | {name} | {len(s)} | {s.n.sum():,} | {fmt(s.net.mean(), '%p')} | {rate(s.lower.mean())} |")
    return lines


def report(old, scores, market, manifest):
    earlier = scores[scores.date < START]
    past, later = market[market.index < START], market[market.index >= START]
    reference = replay(old)
    if original_report(old, reference) != (ROOT / "reports/13_cross.md").read_text(encoding="utf-8"):
        raise ValueError("13차 보고서 재현 실패")
    changed = sum(int((group[k] != new[k]).sum()) for group, new in zip(selections(old), selections(earlier), strict=True)
                  for k in group)
    result = replay(scores)
    if changed or reference["days"] != result["days"][:len(past)]:
        raise ValueError("기존 명단 또는 종합 판단 변경")
    daily, picks = grade(scores, result)
    lines = ["# 시장 상황별 모델 신뢰도와 13차 결과 재현", "",
             "## 먼저 볼 결과", "",
             "| 구간 | 신호일 | 채점 / 예측 | 추가 동의일 | 추가 동의 비용 후 초과 | 같은 날 ML3 대비 | 차이 95% 구간 |",
             "|---|---:|---:|---:|---:|---:|---:|"]
    for label, frame in [("기존", past), ("후속", later)]:
        days = frame.index
        part = scores[scores.date.isin(days)]
        diff = paired(daily, "supported", days)
        lines.append(f"| {label} {days.min():%Y-%m-%d} ~ {days.max():%Y-%m-%d} | {len(days)} | "
                     f"{part.fwd_5.count():,} / {len(part):,} | {diff.count()} | {fmt(daily['supported'].net.loc[days].mean(), '%p')} | "
                     f"{fmt(diff.mean(), '%p')} | {interval(diff, '%p')} |")
    ml2 = daily["base"].loc[later.index]
    gap = daily["supported"].net.loc[later.index] - ml2.net
    warning = (daily["ml4"].warning - daily["ml1"].warning).loc[later.index]
    lines += ["", "추가 동의는 ML3가 상위로 뽑고 ML1 또는 ML2도 상위로 뽑았으며 네 모델 모두 주의로 분류하지 않은 종목이다. "
              "13차에서 정한 조건을 그대로 적용했다. 비교 대상은 추가 동의 종목이 채점된 같은 날의 ML3 상위 전체다.", "",
              f"- 후속 기간에 추가 동의 명단과 같은 날의 ML2 상위 전체 차이는 {fmt(gap.mean(), '%p')}다. "
              f"95% 구간은 {interval(gap, '%p')}다. ML3 대비 개선과 ML2 대비 개선은 구분해야 한다.",
              f"- ML2 상위 명단의 비용 후 초과수익은 {fmt(ml2.net.mean(), '%p')}다. "
              f"대상 평균을 빼기 전의 비용 후 수익률은 {fmt(ml2.absolute.mean())}다.",
              f"- ML4가 주의로 고른 종목 중 실제 하위 10%에 든 비율은 {rate(daily['ml4'].warning.loc[later.index].mean())}다. "
              f"ML1 주의 명단 대비 {fmt(warning.mean(), '%p')} 차이로 95% 구간은 {interval(warning, '%p')}다.",
              "- 모델 자동 전환이나 가중치 변경은 보류한다. 다음 실전 발표에서 같은 날의 ML2 대비 차이와 ML4 주의 적중을 다시 확인한다.", "",
              "후속 기간은 6·7차에서 ML1·2를 평가할 때 살펴봤다. 13차 이후에도 같은 경향이 나타나는지 확인하는 자료다. "
              "두 번째 분할의 모델을 고정했고 후속 자료로 다시 학습하거나 조건을 조정하지 않았다. "
              "현재 배포된 모델의 실전 성과나 새로 봉인한 독립 표본으로 해석할 수 없다.", "",
              "## 시장 구분과 지표", "",
              "- 시장은 코스피·코스닥 종목의 동일 가중 지표다. 직전 거래일 거래대금 1억 원 이상 보통주 중 스팩, 전날·당일 거래정지, 당일 등락률 누락을 제외했다. "
              "시장 지표에 쓰는 개별 일간 등락률만 ±30%로 제한했다.",
              "- 신호일 종가까지 최근 20거래일의 시장 누적 등락이 +3% 초과면 상승, -3% 미만이면 하락, 그 사이는 횡보다. "
              "최근 20거래일 표본 표준편차가 전날까지 100개 표준편차의 75% 분위수를 넘으면 고변동이다. 변동성 구분은 추세와 겹친다.",
              "- 예측 대상은 당일 거래대금 10억 원 이상 연구 종목이다. 상위와 주의는 각각 10%를 내림해 고정하고 동점은 코드 순으로 정한다. "
              "ML4 주의에는 별도 하위 분류 점수를 쓴다. 결과가 없는 종목은 교체하지 않는다.",
              f"- 비용 후 수익률은 다음 거래일 시가부터 5거래일째 종가까지의 수익률에서 왕복 비용 {COST:.2%}p를 뺐다. "
              "비용 후 초과는 여기서 같은 날 채점 가능 종목 전체의 비용 전 평균을 뺀 값이다. "
              "모든 수익률은 날짜별 동일 가중 평균이다. 주의 명단도 매수한 것으로 계산한다. 누적 계좌 수익률과 다르다.",
              "- 양수일은 비용 후 초과수익이 양수인 날의 비율이다. 상위 적중과 하위 혼입은 상위 명단 중 실제 상위·하위 10%였던 비율이다. "
              "주의 적중은 주의 명단 중 실제 하위 10%였던 비율이다. 모델별 확률 보정은 평가하지 않았다.",
              "- 95% 구간은 시드 7로 연속 5거래일을 묶어 2,000회 재표집했다. 해당 시장이 아닌 날과 무신호일을 빈칸으로 남겨 전체 시간 순서를 유지했다. "
              "10일 미만은 구간을 생략했다. 종목 반복, 국면 지속, 여러 조건을 비교한 영향이 남아 있어 우열 확정에는 한계가 있다.", "",
              "## 후속 기간의 모델별 성과", "", *model_table(daily, later), "",
              "## 후속 기간의 같은 날 비교", "",
              "각 열은 앞 명단에서 뒤 명단의 값을 뺀 차이다. 추가 동의와 ML2 비교에는 양쪽을 모두 채점한 날만 썼다.", "",
              *paired_table(daily, later), "",
              "## 후속 기간의 ML3 상위 명단", "",
              "ML4 주의가 겹치는 종목을 먼저 분리한다. 각 그룹과 ML3 전체의 차이는 같은 날끼리 계산한다.", "",
              *comparison_table(daily, later), "", "## 비교 대상을 바꾸거나 일부 신호를 제외한 결과", "",
              *stability(daily, picks, later), "", "## 후속 기간의 종합 판단", "",
              "두 모델 이상이 동의하고 반대 신호가 없을 때 일치로 본다. ML4가 상위와 주의에 모두 들면 따로 분리한다. "
              "한 모델만 신호를 낸 종목과 중립은 표에서 생략했다.", "", *consensus_table(result, later), "",
              "## 기존 기간을 같은 기준으로 나눈 결과", "", *model_table(daily, past), "", *paired_table(daily, past), "",
              *comparison_table(daily, past), "",
              "## 재현 기록", "",
              f"- 기존 {len(old):,}건의 날짜, 종목, 정답과 확정일을 대조했다. 13차 보고서 본문을 그대로 재현했고 상위·주의 명단 변경은 {changed}건이다.",
              f"- 앱 규칙 `{result['rule']}`로 {len(market)}거래일을 다시 채점했다. Python으로 독립 계산한 ML3 전체·추가 동의·ML4 주의 그룹과 건수, 초과수익, 상하위 비율을 대조했다.",
              "- ML1·3·4는 원본 시세와 수급으로 입력을 다시 만들고 재학습했다. ML2는 해당 분할에 저장한 기본형 가중치를 복원해 추론했다. ML2의 초기화부터 학습까지는 재실행하지 않았다.",
              "", "| 평가 시작 | 학습 정답 마감 | ML2 버전 | ML1 최대 오차 | ML2 최대 오차 | ML3 최대 오차 | ML4 상위 / 주의 최대 오차 |",
              "|---|---|---|---:|---:|---:|---:|"]
    for info in manifest["folds"]:
        e = info["error"]
        lines.append(f"| {info['cutoff']} | {info['labelsThrough']} | {info['ml2Version']} | {e['ml1']:.3g} | "
                     f"{e['base']:.3g} | {e['ml3']:.3g} | {e['ml4']:.3g} / {e['risk']:.3g} |")
    lines += ["", "### 로컬 입력과 예측 파일의 SHA-256", ""]
    lines.extend(f"- `{key}` `{value}`" for key, value in manifest["sha256"].items())
    return "\n".join(lines) + "\n"


def main():
    old, scores, market, manifest = load()
    text = report(old, scores, market, manifest)
    market = market.rename(index=lambda d: d.strftime("%Y%m%d"))
    market.to_json(OUT / "market.json", orient="index", double_precision=15)
    (ROOT / "reports/14_regimes.md").write_text(text, encoding="utf-8")
    print(text.split("## 시장 구분")[0])


if __name__ == "__main__":
    main()
