"""앱과 같은 종합 판단 보류 규칙을 14차의 고정 예측으로 평가한다."""
import json
import subprocess

import numpy as np
import pandas as pd

from common import ROOT
from exp13_cross import SCORES
from exp14_regimes import START, fmt, interval, load, rate, regimes
from exp15_risk_filter import plans, outcomes, evaluate

BASKETS = {"ml1": "ML1 공개", "equal": "ML1·2 균등", "raw": "동의·충돌·변동성 적용",
           "upper": "추세 보류까지 적용", "lower": "통합 주의"}


def replay(scores, market):
    frames, baseline = [], []
    for date, part in scores.groupby("date"):
        d = part.set_index("code").sort_index()
        if d.fold.nunique() != 1 or d.fwd_end_5.nunique() != 1 or not (d.labelsThrough < date).all():
            raise ValueError("분할 또는 평가일 오류")
        ranks = d[SCORES].rank(ascending=False, method="first")
        ranks["ens"] = d[["ml1", "base"]].rank(pct=True).mean(axis=1).rank(ascending=False, method="first")
        rows = [[code, *rank, None if pd.isna(y) else float(y)]
                for code, rank, y in zip(d.index, ranks.astype(int).values.tolist(), d.fwd_5, strict=True)]
        frames.append(dict(date=date.strftime("%Y%m%d"), end=d.fwd_end_5.iloc[0].strftime("%Y%m%d"),
                           key=str(d.fold.iloc[0]), market=market.loc[date, ["trend", "highVol"]].to_dict(), rows=rows))
        original = plans(d)
        facts = outcomes(d.fwd_5)
        baseline.append([evaluate(original[key], facts)["before"] for key in ("ml1", "ens")])
    p = subprocess.run(["node", str(ROOT / "replay_policy.mjs")], input=json.dumps(frames, allow_nan=False).encode(),
                       stdout=subprocess.PIPE, check=True)
    output = json.loads(p.stdout)
    daily = pd.json_normalize(output["results"])
    daily.index = pd.to_datetime(daily.pop("date"))
    pd.testing.assert_index_equal(daily.index, market.index, check_names=False)
    np.testing.assert_allclose(daily[["ml1.net", "equal.net"]], baseline, rtol=0, atol=1e-12)
    # 앱과 별개로 확정일과 과거 동일 추세 표본을 다시 확인한다.
    for i, f in enumerate(frames):
        settled = [(x, old) for x, old in zip(daily["raw.excess"].iloc[:i], frames) if old["end"] < f["date"]]
        prev = [x for x, old in settled[-60:] if old["key"] == f["key"]
                and old["market"]["trend"] == f["market"]["trend"] and pd.notna(x)][-20:]
        if daily["check.days"].iat[i] != len(prev) or daily["check.pause"].iat[i] != (len(prev) >= 10 and np.mean(prev) <= 0):
            raise ValueError("확정 신호 또는 추세 보류 불일치")
    return output["policy"], daily


def section(d, market):
    lines = ["| 명단 | 채점일 | 채점 / 선정 | 비용 후 | 비용 후 초과 | 실제 상위 | 실제 하위 |",
             "|---|---:|---:|---:|---:|---:|---:|"]
    for k, title in BASKETS.items():
        s = d.filter(like=k + ".").rename(columns=lambda c: c.split(".")[-1])
        lines.append(f"| {title} | {s.net.count()} | {s.n.sum():,} / {s.selected.sum():,} | {fmt(s.net.mean())} | "
                     f"{fmt(s.excess.mean(), '%p')} | {rate(s.upper.mean())} | {rate(s.lower.mean())} |")
    quota = d["equal.selected"]
    cash = d["upper.net"].where(d["upper.selected"] > 0, 0) * d["upper.selected"] / quota
    lines += ["", f"추세 조건으로 상위 판단을 전부 보류한 날은 {d['check.pause'].sum()}일이다. "
              f"최종 상위 신호가 한 건도 없는 날은 {(d['upper.selected'] == 0).sum()}일이다. "
              f"균등 명단 대비 평균 편입 비중은 {rate((d['upper.selected'] / quota).mean())}다.", "",
              "| 같은 날짜 기준 | 수익률 차이 | 5일 묶음 95% 구간 |", "|---|---:|---:|"]
    for label, gap in [("통합 - ML1", d["upper.net"] - d["ml1.net"]),
                       ("통합 - 균등", d["upper.net"] - d["equal.net"]),
                       ("통합 빈자리 현금 - 균등", cash - d["equal.net"]),
                       ("통합 빈자리 현금 - 추세 보류 전 빈자리 현금",
                        cash - d["raw.net"].where(d["raw.selected"] > 0, 0) * d["raw.selected"] / quota)]:
        lines.append(f"| {label} | {fmt(gap.mean(), '%p')} | {interval(gap, '%p')} |")
    lines += ["", "| 예측일 시장 | 상위 채점 / 시장일 | 통합 비용 후 | 같은 날 균등 대비 | 실제 하위 |",
              "|---|---:|---:|---:|---:|"]
    for label, mask in regimes(market):
        v = d["upper.net"].where(mask)
        lines.append(f"| {label} | {v.count()} / {mask.sum()} | {fmt(v.mean())} | "
                     f"{fmt((v - d['equal.net']).mean(), '%p')} | {rate(d['upper.lower'].where(mask).mean())} |")
    return lines


def main():
    _, scores, market, _ = load()
    version, d = replay(scores, market)
    lines = ["# 17차 판단 보류와 통합 모델", "",
             f"운영 후보 규칙 {version}을 앱의 TypeScript 코드로 재생했다. {len(scores):,}건의 14차 예측을 사용했다. "
             "이미 여러 차례 확인한 연구 자료이므로 이 실험으로 운영 전환을 승인하지 않는다.", "",
             "- ML1·2 균등 순위 상단과 하단 각 10% 안에서 같은 방향으로 두 모델 이상이 동의하고 ML1 또는 ML2가 포함돼야 한다. "
             "상반된 신호와 ML4 양쪽은 보류한다. 고변동일에는 ML1과 ML2 모두 동의해야 한다.",
             "- 전날까지 확정된 60거래일 중 같은 분할과 추세의 최근 최대 20개 원 후보 명단에서 비용 후 평균 초과가 0 이하이면 10일째부터 다음 상위 판단을 보류한다. "
             "주의 판단은 유지하고 원 후보는 계속 채점한다. 16차 동적 가중치는 사용하지 않았다.",
             "- 다음 거래일 시가부터 5거래일째 종가까지 왕복 0.25%p 차감 후 일별 평균이다. 초과는 전체 채점 종목의 비용 전 평균 대비다. "
             "실제 상·하위는 결과가 확인된 전체 후보의 각 10%다. 주의도 매수 기준이다.",
             "- 미채점 종목은 교체하지 않는다. 별도 표시가 없는 비교는 양쪽 모두 결과가 있는 날만 쓴다. "
             "빈자리 현금은 균등 명단 정원 중 미선정 비중을 수익과 비용 0으로 둔다. 전량 미채점은 현금 처리하지 않는다. "
             "95% 구간은 연속 5거래일 묶음을 2,000회 재표집했다. 추세와 변동성은 겹친다.", ""]
    for title, part in [("후속", market.loc[START:]), ("기존", market[market.index < START])]:
        lines += [f"## {title} {len(part)}거래일", "", *section(d.loc[part.index], part), ""]
    result = "\n".join(lines)
    (ROOT / "reports/17_policy.md").write_text(result, encoding="utf-8")
    print(result)


if __name__ == "__main__":
    main()
