"""동일 날짜·종목에서 비교한다. 순위는 정답을 확인하기 전에 고정한다."""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

from common import COST, DATA, ROOT, LOCKBOX_FIXED
from evaluate import ic

NAMES = {"ml1": "ML1", "base": "ML2 기본", "ens": "ML1·기본 순위 평균", "breadth": "ML2 상승 비중",
         "flow": "ML2 수급 변화", "weighted": "ML1 ⅔ + 기본 ⅓", "breadth_ens": "ML1·상승 비중 순위 평균"}
BLENDS = {"ens", "weighted", "breadth_ens"}


def load_full_scores(folder):
    """저장된 전체 학습 결과를 재채점하기 전에 두 구간의 입력과 모델 버전을 대조한다."""
    frames, runs = [], []
    for k in (1, 2):
        part = folder / f"fold{k}"
        frame = pd.read_parquet(folder / f"fold{k}.parquet")
        if not frame["fold"].eq(k).all() or frame["date"].nunique() != 30:
            raise ValueError(f"ML2 구간 {k}의 날짜 또는 구간 번호 오류")
        original = pd.read_parquet(part / "ml1.parquet")
        pd.testing.assert_frame_equal(frame[original.columns], original, check_exact=True)
        for variant in ("base", "breadth", "flow"):
            path = part / variant
            model = json.loads((path / "ml2.json").read_text(encoding="utf-8"))
            parity = json.loads((path / "parity_ml2.json").read_text(encoding="utf-8"))
            if (model["version"] != parity["version"] or model["context"] != variant
                    or pd.Timestamp(model["labelsThrough"]) >= frame["date"].min()
                    or parity["date"] != frame["date"].max().strftime("%Y%m%d")):
                raise ValueError(f"ML2 구간 {k} {variant} 버전 또는 날짜 불일치")
            expected = pd.read_parquet(path / "scores.parquet")
            pd.testing.assert_frame_equal(frame[["date", "code", variant]], expected, check_exact=True)
            runs.append((k, model))
        frames.append(frame)
    if (frames[0]["date"].max() >= frames[1]["date"].min()
            or len({model["seed"] for _, model in runs}) != 1):
        raise ValueError("두 구간의 시간순 분할 또는 학습 시드 불일치")
    data = pd.concat(frames, ignore_index=True)
    if not ((data["date"] < data["fwd_end_5"]) & (data["fwd_end_5"] < pd.Timestamp(LOCKBOX_FIXED))).all():
        raise ValueError("연구 기간 밖의 정답")
    return data, runs


def add_blends(scores: pd.DataFrame, extended: bool):
    """모든 당일 후보가 순위의 분모다. 예비 실험을 본 뒤 고정한 두 결합은 전체 학습에서만 비교한다."""
    cols = ["ml1", "base"] + (["breadth"] if extended else [])
    if not np.isfinite(scores[cols].to_numpy()).all():
        raise ValueError("후보 모델 예측 누락")
    ranks = scores.groupby("date")[cols].rank(pct=True)
    scores = scores.copy()
    scores["ens"] = (ranks["ml1"] + ranks["base"]) / 2
    if extended:
        scores["weighted"] = (2 * ranks["ml1"] + ranks["base"]) / 3
        scores["breadth_ens"] = (ranks["ml1"] + ranks["breadth"]) / 2
    return scores


def close_regimes(scores):
    """신호일 장 마감 시점의 시장별 상승 비율을 대상 종목 수에 비례해 합친다."""
    b = scores["breadth_at_close"]
    if not b.between(0, 1).all():
        raise ValueError("마감 시점 시장 상승 비율 오류")
    daily = b.groupby(scores["date"]).mean()
    return pd.Series(np.select([daily < 0.4, daily > 0.6], ["약세", "강세"], default="중립"), index=daily.index)


def block_ci(difference: pd.Series, block=5, n_boot=2000):
    """같은 날의 성과 차이를 연속 5일씩 재표집해 수익률 기간의 겹침을 반영한다."""
    a = difference.to_numpy(dtype=float)
    if len(a) < 2 * block or not np.isfinite(a).all():
        raise ValueError("날짜 묶음 추정에 필요한 연속 표본 부족")
    rng = np.random.default_rng(7)
    starts = rng.integers(len(a) - block + 1, size=(n_boot, (len(a) + block - 1) // block))
    idx = (starts[:, :, None] + np.arange(block)).reshape(n_boot, -1)
    return np.quantile(a[idx[:, :len(a)]].mean(axis=1), [0.025, 0.975])


def daily_scores(scores: pd.DataFrame, extended=False):
    """실전과 같은 코드 순으로 동점을 처리하고 한 모델이라도 채점 불가능한 날은 함께 제외한다."""
    scores = scores.sort_values(["date", "code"]).copy()
    if scores.duplicated(["date", "code"]).any():
        raise ValueError("날짜별 종목 중복")
    scores = add_blends(scores, extended)
    keys = [k for k in NAMES if k in scores]
    if not np.isfinite(scores[keys].to_numpy()).all():
        raise ValueError("후보 모델 예측 누락")
    days = []
    for date, group in scores.groupby("date"):
        valid = group.dropna(subset=["xs_5", "y"])
        if len(valid) < 50 or valid["y"].nunique() < 2:
            continue
        k = max(1, len(group) // 10)
        row = {"date": date, "fold": group["fold"].iat[0], "down": valid["fwd_5"].mean() < 0}
        if extended:
            actual = valid["xs_5"].rank(ascending=False, method="first")
            tail = len(valid) // 10
            row["random_tail"] = tail / len(valid)
            median = valid["xs_5"].median()
        for key in keys:
            ranked = group.sort_values(key, ascending=False, kind="stable")
            row[key + "_net"] = ranked.head(k)["xs_5"].mean() - COST
            row[key + "_bottom"] = ranked.tail(k)["xs_5"].mean()
            row[key + "_auc"] = roc_auc_score(valid["y"], valid[key])
            if extended:
                picks = ranked.head(k).dropna(subset=["xs_5", "y"])
                positions = actual.loc[picks.index]
                row[key + "_upper"] = (positions <= tail).mean()
                row[key + "_lower"] = (positions > len(valid) - tail).mean()
                row[key + "_median"] = (picks["xs_5"] > median).mean()
            if key not in BLENDS:
                row[key + "_brier"] = ((valid[key] - valid["y"]) ** 2).mean()
        days.append(row)
    if not days:
        raise ValueError("공통 평가일 없음")
    return pd.DataFrame(days).set_index("date").dropna(), keys


def write_report(scores, screen, seed, epochs, replay=False, runs=None, krx_rank=False):
    extended = not screen and not replay
    daily, keys = daily_scores(scores, extended)
    if len(daily) != scores["date"].nunique():
        raise ValueError("공통 평가일 누락으로 연속 5일 비교 불가")
    run = "예비 실험" if screen else "전체 학습 실험"
    if replay:
        title = "ML2 공통 학습 코드로 7차 실험 재현"
        scope = "이미 여러 번 본 시험 구간이다. 모델 교체 근거로 사용하지 않는다."
        stem = "07_seq_replay"
    else:
        title = "11차 ML2 입력 비교"
        scope = "기존 시험 구간 시작 전, 정답이 확정된 마지막 60개 신호일을 30일씩 나눠 다시 학습했다."
        stem = "11_ml2"
    limit = min(3, epochs) if screen and not replay else epochs
    if krx_rank:
        stem += "_krx"
        title += " · 거래소 일간 등락률 순위로 재학습"
    settings = "구간별 최대 학습 20,000건과 조기 종료용 5,000건" if screen else "구간별 전체 학습·조기 종료 표본"
    lines = [
        f"# {title} · {run}", "",
        f"- {scope}",
        f"- {daily.index.min():%Y-%m-%d}~{daily.index.max():%Y-%m-%d} · {len(daily)}거래일 · {len(scores):,}건 중 정답 미확인 {scores['xs_5'].isna().sum():,}건",
        f"- {settings} · 같은 분할, 시드 {seed} · ML2 최대 {limit}회 학습",
        "- 당일 거래대금 10억 원 이상 대상의 평균 대비 5거래일 초과수익을 사용했다. 상위 10%는 왕복 비용 가정 0.25%p를 차감했다.",
        "- 하락기는 대상 평균 5일 수익률이 음수였던 날이다. Brier 점수는 평균 초과 여부에 대한 보정 전 오차이며 낮을수록 좋다.",
        "- 상·하위 명단은 정답이 없는 종목까지 포함해 확정하고, 채점할 수 없는 자리는 비워 뒀다.",
    ]
    if not replay:
        lines += ["- 상승 비중은 해당 시장에서 거래정지를 뺀 상승 종목 비율이다. 수급 변화는 외국인과 기관 각각의 순매수 금액을 거래대금으로 나눠 최근 5일 평균과 직전 5일 평균의 차이를 구했다.",
                  "- 과거 날짜별 업종 자료가 없어 업종 대비 성과는 제외했다."]
    lines += ["", "## 공통 평가일 평균", "",
              f"하락기 {int(daily['down'].sum())}일을 따로 표시했다. 순위 평균에는 확률 오차를 계산하지 않는다.", "",
              "| 모델 | 일별 AUC | 상위 비용 후 | 하위 비용 전 | 하락기 상위 비용 후 | Brier |",
              "|---|---:|---:|---:|---:|---:|"]
    for key in keys:
        loss = "—" if key in BLENDS else f"{daily[key + '_brier'].mean():.5f}"
        down = daily.loc[daily["down"], key + "_net"]
        down_text = f"{down.mean():+.2%}" if len(down) else "—"
        net = daily[key + '_net'].mean()
        net_text = f"{net:+.3%}" if abs(net) < 0.00005 else f"{net:+.2%}"
        lines.append(f"| {NAMES[key]} | {daily[key + '_auc'].mean():.4f} | {net_text} | "
                     f"{daily[key + '_bottom'].mean():+.2%} | {down_text} | {loss} |")
    lines += ["", "## 상위 10%의 비용 차감 후 차이", "",
              "같은 날 두 모델의 차이를 연속 5거래일 단위로 2,000번 재표집한 95% 구간이다. 여러 후보를 동시에 비교한 탐색 결과다.", "",
              "| 후보 | 비교 기준 | 차이 | 95% 구간 |", "|---|---|---:|---:|"]
    for key in keys[1:]:
        ref = "ml1" if key in BLENDS or key == "base" else "base"
        diff = daily[key + "_net"] - daily[ref + "_net"]
        lo, hi = block_ci(diff)
        lines.append(f"| {NAMES[key]} | {NAMES[ref]} | {diff.mean():+.2%}p | {lo:+.2%}p ~ {hi:+.2%}p |")
    if extended:
        for key, ref in (("weighted", "ens"), ("breadth_ens", "ens"), ("breadth", "ml1"), ("flow", "ml1")):
            diff = daily[key + "_net"] - daily[ref + "_net"]
            lo, hi = block_ci(diff)
            lines.append(f"| {NAMES[key]} | {NAMES[ref]} | {diff.mean():+.2%}p | {lo:+.2%}p ~ {hi:+.2%}p |")
        lines += ["", "## 비용 후 초과수익의 불확실성", "",
                  "모델 간 차이와 별개로 각 모델의 일별 상위 10% 비용 후 초과수익을 5거래일씩 재표집했다. "
                  "95% 구간에 0이 포함되면 양의 초과수익을 확정하기 어렵다.", "",
                  "| 모델 | 비용 후 평균 | 95% 구간 |", "|---|---:|---:|"]
        for key in keys:
            net = daily[key + "_net"]
            lo, hi = block_ci(net)
            lines.append(f"| {NAMES[key]} | {net.mean():+.3%} | {lo:+.2%} ~ {hi:+.2%} |")
        regime = close_regimes(scores).reindex(daily.index)
        lines += ["", "## 신호일에 알 수 있던 시장 상황별 상위 10% 비용 후 초과수익", "",
                  "코스피·코스닥 당일 상승 비율을 대상 종목 수로 가중했다. 40% 미만은 약세, 60% 초과는 강세로 구분했다. "
                  "앞 표의 하락기는 신호 이후 5거래일의 결과를 기준으로 나눈 값이며 모델 입력에 쓰지 않는다.", "",
                  "결합 모델은 모두 당일 백분위를 사용했다. 예비 실험을 본 뒤 가중치와 후보를 고정했다. 평가 기간은 예비 실험과 같다.", ""]
        groups = ["약세", "중립", "강세"]
        lines += ["| 모델 | " + " | ".join(f"{label} {int((regime == label).sum())}일" for label in groups) + " |",
                  "|---|---:|---:|---:|"]
        for key in keys:
            cells = [daily.loc[regime == label, key + "_net"].mean() for label in groups]
            lines.append(f"| {NAMES[key]} | " + " | ".join("—" if pd.isna(x) else f"{x:+.2%}" for x in cells) + " |")
        lines += ["", "## 각 모델이 뽑은 상위 10%의 실제 성적 분포", "",
                  "예측 당시 명단을 고정한 뒤 결과를 확인할 수 있는 종목 중 각 구간에 든 비율을 날짜별로 구해 평균했다. "
                  "실제 순위는 같은 날 평가할 수 있는 전체 종목의 수익률로 정하고 동점은 종목코드 순으로 나눴다. "
                  f"무작위로 뽑을 경우 실제 상위 또는 하위 10%에 각각 속할 기대 비율은 {daily['random_tail'].mean():.2%}다.",
                  "", "| 모델 | 실제 중앙값 초과 | 실제 상위 10% | 실제 하위 10% | 신호일 강세 때 실제 상위 10% |",
                  "|---|---:|---:|---:|---:|"]
        for key in keys:
            upper_strong = daily.loc[regime == "강세", key + "_upper"]
            strong = f"{upper_strong.mean():.2%}" if len(upper_strong) else "—"
            lines.append(f"| {NAMES[key]} | {daily[key + '_median'].mean():.2%} | {daily[key + '_upper'].mean():.2%} | "
                         f"{daily[key + '_lower'].mean():.2%} | {strong} |")
    if replay:
        # 이전 실험의 월별 성과, 순위상관, IC도 재현할 수 있게 남긴다.
        scores = scores.copy()
        ranks = scores.groupby("date")[["ml1", "base"]].rank(pct=True)
        scores["ens"] = (ranks["ml1"] + ranks["base"]) / 2
        corr = ranks.groupby(scores["date"]).apply(lambda g: g["ml1"].corr(g["base"])).mean()
        lines += ["", f"ML1과 ML2 기본 점수의 날짜별 순위상관 평균은 {corr:.3f}이다.", "",
                  "| 모델 | 일별 AUC 95% 구간 | 상위 비용 전 | 상위−하위 | IC (t) |", "|---|---:|---:|---:|---:|"]
        for key in keys:
            lo, hi = block_ci(daily[key + "_auc"])
            top = daily[key + "_net"].mean() + COST
            spread = top - daily[key + "_bottom"].mean()
            icm, ict = ic(scores, key, "xs_5")
            lines.append(f"| {NAMES[key]} | {lo:.4f} ~ {hi:.4f} | {top:+.2%} | {spread:+.2%}p | {icm:.3f} ({ict:.1f}) |")
    lines += ["", "## 기간별 비교", "", "| 신호일 | 모델 | AUC | 상위 비용 후 | 하위 비용 전 |", "|---|---|---:|---:|---:|"]
    group = daily.index.to_period("M") if replay else "fold"
    for _, part in daily.groupby(group):
        for key in keys:
            lines.append(f"| {part.index.min():%Y-%m-%d}~{part.index.max():%Y-%m-%d} | {NAMES[key]} | "
                         f"{part[key + '_auc'].mean():.4f} | {part[key + '_net'].mean():+.2%} | {part[key + '_bottom'].mean():+.2%} |")
    if runs:
        lines += ["", "## 구간별 모델 기록", "",
                  "조기 종료 기준은 과거 검증 기간의 일별 AUC다. 아래 값은 평가 기간의 성적과 구분한다.", "",
                  "| 구간 | 입력 | 정답 확정일 | 선택 회차 | 검증 AUC | 모델 버전 |", "|---|---|---|---:|---:|---|"]
        for fold, model in runs:
            lines.append(f"| {fold} | {NAMES[model['context']]} | {model['labelsThrough']} | {model['bestEpoch']} | "
                         f"{model['esAuc']:.5f} | {model['version']} |")
    lines += ["", "기존 모델을 유지한다. 실제 교체 판단에는 새 기간의 공개 점수와 별도 확률 보정 검증이 필요하다."]
    path = ROOT / "reports" / (stem + ("_screen" if screen else "") + ".md")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def full_report(epochs, krx_rank=False):
    scores, runs = load_full_scores(DATA / ("ml2_research_krx" if krx_rank else "ml2_research"))
    if any(("krx_ret_1_rk" in model["rankCols"]) != krx_rank for _, model in runs):
        raise ValueError("모델별 1일 등락률 순위 기준 불일치")
    return write_report(scores, False, runs[0][1]["seed"], epochs, runs=runs, krx_rank=krx_rank)
