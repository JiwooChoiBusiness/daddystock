"""관리자 요청서에서 재학습 후보를 만들고 버전별로 보관한다. 학습으로 운영 가중치를 바꾸지 않는다."""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from common import DATA, REPO, ROOT

APP = REPO / "lib/ml"
REGISTRY = DATA / "versions"
FILES = {"ML1": "model.json", "ML2": "ml2.json", "ML3": "ml3.json", "ML4": "ml4.json"}
BUNDLE = (*FILES.values(), "challengers.json", "calib.json")


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")


def archive():
    hashes = {f: digest(APP / f) for f in BUNDLE}
    ref = hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()[:16]
    folder = REGISTRY / ("release-" + ref)
    if not folder.exists():
        folder.mkdir(parents=True)
        for f in BUNDLE:
            shutil.copyfile(APP / f, folder / f)
        write(folder / "manifest.json", {"hashes": hashes, "versions": versions(folder)})
    if read(folder / "manifest.json")["hashes"] != hashes or any(digest(folder / f) != hashes[f] for f in BUNDLE):
        raise ValueError("운영 백업과 체크섬 불일치")
    return folder


def versions(folder):
    return {name: read(folder / file)["version"] for name, file in FILES.items()}


def replace(path, source):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(source.read_bytes())
    os.replace(f.name, path)


def restore(folder):
    manifest = read(folder / "manifest.json")
    if set(manifest["hashes"]) != set(BUNDLE) or any(
            digest(folder / f) != manifest["hashes"][f] for f in BUNDLE):
        raise ValueError("복구 대상 파일 또는 체크섬 불일치")
    current = archive()
    try:
        for f in BUNDLE:
            replace(APP / f, folder / f)
    except OSError:
        for f in BUNDLE:
            replace(APP / f, current / f)
        raise
    print("복구 전 백업", current)
    print("로컬 복구 완료 · 테스트와 배포 필요", versions(APP))


def validate(op):
    date = dt.datetime.strptime(op["date"], "%Y%m%d").date()
    key = json.loads(op["key"])
    requested = op["retrain"]
    if (op["version"] != 1 or key[0] != op["version"] or key[1:5] != list(versions(APP).values())
            or not 20 <= op["days"] <= 60 or not requested or not set(requested) <= set(FILES)
            or len(requested) != len(set(requested)) or op["mode"] != "baseline"
            or not op["lastEnd"] or op["lastEnd"] >= op["date"]):
        raise ValueError("재학습 요청서와 운영 버전 또는 실전 기간 불일치")
    return date, requested


def check_data(date):
    import pandas as pd

    latest = [pd.read_parquet(DATA / f, columns=["date"]).date.max().date()
              for f in ("prices.parquet", "flows.parquet")]
    if latest[0] != latest[1] or latest[0] < date:
        raise ValueError(f"시세·수급 종료일을 맞추고 요청일 {date} 이상으로 갱신하세요. 현재 {latest}")
    return latest[0]


def train(op):
    date, requested = validate(op)
    through = check_data(date)
    release = archive()
    REGISTRY.mkdir(parents=True, exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix=f"candidate-{through}-", dir=REGISTRY))
    write(folder / "request.json", op)
    jobs = []
    if "ML1" in requested:
        jobs.append("from train_final import main")
    if "ML2" in requested:
        jobs.append("from train_ml2_final import main")
    if set(requested) & {"ML3", "ML4"}:
        jobs.append("from exp12_tail import export_candidate as main")
    for job in jobs:
        # 학습기별 메모리와 TensorFlow 초기화 순서를 분리한다.
        src = job + "\nfrom pathlib import Path\nimport sys\nmain(Path(sys.argv[1]))"
        subprocess.run([sys.executable, "-B", "-c", src, str(folder)], cwd=ROOT, check=True,
                       env={**os.environ, "ML2_THROUGH": str(through), "ML2_VARIANT": "base"})
    if release != archive() or through != check_data(date):
        raise ValueError("학습 중 기준 버전 또는 자료 종료일 변경")
    challengers = {m: read(folder / FILES[m]) for m in requested}
    for m, model in challengers.items():
        if (not model["version"] or model["version"] == versions(APP)[m]
                or dt.date.fromisoformat(model["labelsThrough"]) > through):
            raise ValueError("중복 버전 또는 학습 종료일 오류 " + m)
    write(folder / "challengers.json", challengers)
    write(folder / "manifest.json", {"release": release.name, "through": str(through),
          "versions": {k: v["version"] for k, v in challengers.items()},
          "hashes": {p.name: digest(p) for p in folder.glob("*.json")}})
    return folder


def register(folder):
    manifest = read(folder / "manifest.json")
    bundle = folder / "challengers.json"
    if (manifest["release"] != archive().name or digest(bundle) != manifest["hashes"]["challengers.json"]
            or {k: v["version"] for k, v in read(bundle).items()} != manifest["versions"]):
        raise ValueError("학습 당시 기준 버전 또는 후보 체크섬 불일치")
    replace(APP / "challengers.json", bundle)
    print("비교 전용 후보 등록 · 테스트와 배포 필요", manifest["versions"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest="action", required=True)
    subs.add_parser("archive")
    for cmd in ("train", "register", "restore"):
        subs.add_parser(cmd).add_argument("path", type=Path)
    args = parser.parse_args()
    if args.action == "archive":
        print(archive())
    elif args.action == "train":
        print(train(read(args.path)))
    elif args.action == "register":
        register(args.path)
    else:
        restore(args.path)


if __name__ == "__main__":
    main()
