"""기존 시점별 예측을 앱의 동일한 종합 규칙으로 비교한다. 학습과 모델 선택은 하지 않는다."""
from __future__ import annotations

import json
import subprocess

import numpy as np
import pandas as pd

from common import COST, DATA, ROOT
from ml2_report import load_full_scores

SCORES = ["ml1", "base", "ml3", "ml4", "risk"]
GROUPS = {
    "upper": "상위 일치", "lower": "주의 일치", "conflict": "모델 간 충돌", "both": "ML4 양쪽",
    "singleUpper": "상위 한 곳", "singleLower": "주의 한 곳", "neutral": "중립",
}
RANK = {"ml3All": "ML3 상위 전체", "supported": "ML1 또는 ML2도 상위, 주의 없음",
        "flagged": "ML4 주의와 겹침", "rest": "나머지"}


def replay(scores):
    if scores.duplicated(["date", "code"]).any() or not np.isfinite(scores[SCORES]).all().all():
        raise ValueError("예측 누락 또는 종목 중복")
    data = scores.sort_values(["date", "code"])
    frames = []
    for date, group in data.groupby("date"):
        ranks = group[SCORES].rank(ascending=False, method="first").astype(int)
        if group.fold.nunique() != 1 or not (group.fwd_end_5 > date).all():
            raise ValueError("구간 또는 정답 확정일 오류")
        # 모든 후보의 순위를 먼저 고정한다. 미채점 행의 수익률은 null로 보존한다.
        rows = [[code, *rank, None if pd.isna(y) else float(y)]
                for code, rank, y in zip(group.code, ranks.values.tolist(), group.fwd_5)]
        frames.append(dict(date=date.strftime("%Y%m%d"), fold=int(group.fold.iat[0]), rows=rows))
    proc = subprocess.run(["node", str(ROOT / "replay_cross.mjs")], check=True, capture_output=True,
                          input=json.dumps(frames, allow_nan=False).encode())
    result = json.loads(proc.stdout)
    for frame, day in zip(frames, result["days"], strict=True):
        groups = day["groups"]
        count = lambda keys, field: sum(groups.get(k, {}).get(field, 0) for k in keys)
        if (day["date"] != frame["date"] or count(GROUPS, "selected") != len(frame["rows"])
                or count(GROUPS, "n") != sum(r[-1] is not None for r in frame["rows"])
                or count(["supported", "flagged", "rest"], "selected") != len(frame["rows"]) // 10):
            raise ValueError("명단 중복 또는 집계 누락")
    return result


def pct(value):
    return "-" if value is None else f"{value:+.3%}"


def net(s):
    return None if s.get("excess") is None else s["excess"] - COST


def paired_interval(values, block=5):
    """거래일 순서와 무신호일을 유지한 채 5일 단위로 뽑고 쌍이 있는 날만 평균한다."""
    values = np.asarray(values, dtype=float)
    if np.isfinite(values).sum() < 2 * block:
        return None
    rng = np.random.default_rng(7)
    starts = rng.integers(len(values) - block + 1, size=(2000, (len(values) + block - 1) // block))
    idx = (starts[:, :, None] + np.arange(block)).reshape(2000, -1)
    draw = values[idx[:, :len(values)]]
    valid = np.isfinite(draw).sum(axis=1)
    return np.quantile(np.nansum(draw[valid > 0], axis=1) / valid[valid > 0], [0.025, 0.975])


def supported_check(scores, result):
    """독립적으로 순위를 다시 계산하고 날짜·종목 쏠림에 대한 민감도를 확인한다."""
    data = scores.sort_values(["date", "code"])
    group = data.groupby("date")
    ranks = group[SCORES].rank(method="first", ascending=False)
    n = group.code.transform("size")
    k = n // 10
    mask = ((ranks.ml3 <= k) & ((ranks.ml1 <= k) | (ranks.base <= k))
            & (ranks.ml1 <= n - k) & (ranks.base <= n - k) & (ranks.risk > k))
    picks = data[mask].dropna(subset=["xs_5"])
    daily = picks.groupby("date").xs_5.mean() - COST
    for day in result["days"]:
        stats = day["groups"].get("supported", {})
        expected = daily.get(pd.Timestamp(day["date"]), np.nan)
        if stats.get("n"):
            np.testing.assert_allclose(expected, stats["sum"] / stats["n"] - COST, atol=1e-12)
        elif np.isfinite(expected):
            raise ValueError("ML3 교차 확인 명단 불일치")
    if len(daily) < 6 or picks.code.nunique() < 2:
        return ["민감도 비교 표본 부족"]
    without = [picks[picks.code != code].groupby("date").xs_5.mean().mean() - COST for code in picks.code.unique()]
    return [
        f"이 그룹에서 채점한 {len(picks)}건은 {picks.code.nunique()}개 종목이다. 하루 표본 중앙값은 {picks.groupby('date').size().median():g}건이다.",
        f"비용 후 일별 초과수익의 중앙값은 {daily.median():+.3%}, 양수였던 날은 {int((daily > 0).sum())}/{len(daily)}일이다.",
        f"성과가 가장 높았던 5일을 빼면 평균은 {daily.sort_values().iloc[:-5].mean():+.3%}다. "
        f"종목을 하나씩 통째로 뺐을 때 평균 범위는 {min(without):+.3%} ~ {max(without):+.3%}다.",
        "종목을 빼는 비교에서도 원래의 시장 기준선과 선정 명단은 유지했다. 표본이 사라진 날은 해당 평균에서 빠진다.",
    ]


def report(scores, result):
    summary = result["summary"]
    lines = ["# ML 모델 상호 검증", "",
             f"규칙 {result['rule']} · {scores.date.min():%Y-%m-%d} ~ {scores.date.max():%Y-%m-%d} · "
             f"{len(result['days'])}거래일 · {len(scores):,}건 중 결과 미확인 {scores.fwd_5.isna().sum():,}건.",
             "11차와 12차의 동일한 과거 예측을 재사용했다. 이미 검토한 연구 기간이며 독립 검증이나 현재 배포 가중치의 실전 성적이 아니다.",
             "ML2는 당시 기본형을 사용했다. ML1·2 순위 평균은 별도의 표로 세지 않았다.",
             "명단은 결과 확인 전에 고정한다. 미채점 종목을 교체하지 않는다. 각 지표는 채점 가능한 날의 일별 평균이다.",
             "다음 거래일 시가부터 5거래일째 종가까지 대상 평균 대비 초과수익을 비교한다. "
             "비용 후 열은 해당 명단을 매수했다고 가정해 왕복 비용 0.25%p를 뺀 값이다. 주의 명단은 공매도 수익률을 의미하지 않는다.", ""]

    def table(title, rows):
        lines.extend(["## " + title, "", "| 그룹 | 일수 | 선정 | 채점 | 비용 전 | 비용 후 | 전반 비용 후 | 후반 비용 후 | 실제 상위 | 실제 하위 |",
                      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|"])
        for key, name in rows.items():
            s = summary.get(key, {})
            a, b = (net(f.get(key, {})) for f in result["folds"])
            upper, lower = (f"{s[k]:.2%}" if s.get(k) is not None else "-" for k in ("upper", "lower"))
            lines.append(f"| {name} | {s.get('days', 0)} | {s.get('selected', 0):,} | {s.get('n', 0):,} | "
                         f"{pct(s.get('excess'))} | {pct(net(s))} | {pct(a)} | {pct(b)} | {upper} | {lower} |")
        lines.append("")

    table("종목별 종합 판단", GROUPS)
    lines += ["두 곳 이상이 같은 방향이고 반대 판단이 없을 때 일치로 분류한다. ML4가 상위와 주의에 동시에 들면 먼저 분리한다.", ""]
    table("ML3 상위 명단 안에서 비교", RANK)
    lines += ["ML4 주의에 해당하면 다른 조건보다 먼저 분리한다. 셋으로 나눈 명단은 서로 겹치지 않는다.", ""]
    for key, name in (("supported", "ML1 또는 ML2도 상위이고 주의가 없는 그룹"), ("flagged", "ML4 주의와 겹친 그룹")):
        values = []
        for day in result["days"]:
            g = day["groups"]
            if g.get(key, {}).get("n", 0) and g["ml3All"]["n"]:
                values.append(g[key]["sum"] / g[key]["n"] - g["ml3All"]["sum"] / g["ml3All"]["n"])
            else:
                values.append(np.nan)
        count = np.isfinite(values).sum()
        if count:
            np.testing.assert_allclose(summary[key]["vsMl3"], np.nanmean(values), atol=1e-12)
            note = f"- {name}의 같은 날짜 ML3 상위 전체 대비 차이 {np.nanmean(values) * 100:+.3f}%p ({count}일)"
            interval = paired_interval(values)
            if interval is not None:
                lo, hi = interval
                note += f" · 5거래일 묶음 재표집 95% 구간 [{lo * 100:+.2f}, {hi * 100:+.2f}]%p"
            lines.append(note)
    lines.extend(["", "시계열에서 신호가 없는 날을 남겨 두고 연속 5거래일씩 2,000번 다시 뽑았다. 각 표본에서 두 값이 모두 있는 날만 평균했다.",
                  "여러 조합을 살펴본 탐색 결과이며 종목 중복과 선택 편향이 남는다.", "",
                  "### ML3 상위 중 ML1 또는 ML2도 상위이고 주의가 없는 그룹", "", *supported_check(scores, result), ""])
    table("모델 두 개씩 비교", {f"{i}-{key}": f"{a}·{b} {GROUPS[key]}" for i, (a, b) in enumerate(result["pairs"])
                          for key in ("upper", "lower", "conflict")})
    lines += ["각 쌍에서 다른 모델의 판단은 사용하지 않는다. ML4가 양쪽이면 ML4가 들어간 쌍에서만 제외한다. 서로 다른 쌍의 표본은 겹칠 수 있다."]
    return "\n".join(lines) + "\n"


def main():
    scores = pd.read_parquet(DATA / "tail_research.parquet")
    ref, _ = load_full_scores(DATA / "ml2_research")
    cols = ["date", "code", "fold", "fwd_5", "xs_5", "fwd_end_5", "ml1", "base"]
    pd.testing.assert_frame_equal(scores[cols], ref[cols], check_exact=True)
    result = replay(scores)
    text = report(scores, result)
    (ROOT / "reports/13_cross.md").write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
