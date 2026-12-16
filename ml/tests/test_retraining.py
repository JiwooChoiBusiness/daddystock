"""격리된 모형 파일로 요청서 검증, 후보 등록 및 복구를 시험한다."""
import datetime as dt
import json
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import manage_retraining as manage


@pytest.fixture()
def local(tmp_path, monkeypatch):
    app = tmp_path / "models"
    app.mkdir()
    monkeypatch.setattr(manage, "APP", app)
    monkeypatch.setattr(manage, "REGISTRY", tmp_path / "history")
    for f in manage.BUNDLE:
        manage.write(app / f, {"version": "v1"} if f in manage.FILES.values() else {})
    return app


def request():
    return {"key": json.dumps([1, "v1", "v1", "v1", "v1"]), "date": "20261216", "version": 1,
            "lastEnd": "20261215", "mode": "baseline", "days": 20, "retrain": ["ML4"]}


def test_version_archive_and_restore(local):
    backup = manage.archive()
    assert manage.archive() == backup
    manage.write(local / "model.json", {"version": "second"})
    latest = manage.archive()
    assert latest != backup
    manage.restore(backup)
    assert manage.versions(local)["ML1"] == "v1"
    manage.write(latest / "ml4.json", {"version": "changed"})
    with pytest.raises(ValueError, match="체크섬"):
        manage.restore(latest)
    assert manage.archive() == backup


@pytest.mark.parametrize("change", [{"days": 19}, {"mode": "live"}, {"retrain": ["wrong"]},
                                    {"lastEnd": "20261216"}, {"key": "[1, 2, 3, 4, 5]"}])
def test_reject_mixed_or_premature(local, change):
    with pytest.raises(ValueError):
        manage.validate({**request(), **change})


def test_targeted_retrain_isolated(local, monkeypatch):
    def fake_job(cmd, cwd, check, env):
        assert "exp12_tail" in cmd[-2] and check
        folder = Path(cmd[-1])
        for name in ("ml3", "ml4"):
            manage.write(folder / (name + ".json"), {"labelsThrough": "2026-12-15", "version": "v2"})

    monkeypatch.setattr(manage.subprocess, "run", fake_job)
    monkeypatch.setattr(manage, "check_data", lambda _: dt.date(2026, 12, 16))
    release = manage.archive()
    folder = manage.train(request())
    assert release == manage.archive()
    manage.register(folder)
    assert list(manage.read(local / "challengers.json")) == ["ML4"]
    assert manage.versions(local)["ML4"] == "v1"
    manage.restore(release)
    manage.write(folder / "challengers.json", {})
    with pytest.raises(ValueError, match="체크섬"):
        manage.register(folder)
    assert manage.read(local / "challengers.json") == {}
