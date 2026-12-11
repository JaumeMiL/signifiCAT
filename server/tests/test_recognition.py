"""Lane A: synthetic takes -> trained model -> /api/classify recognises a sign it has not seen."""

import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

ML = Path(__file__).resolve().parents[2] / "ml"
sys.path.insert(0, str(ML))

import synth  # noqa: E402
import train  # noqa: E402

from app.main import create_app  # noqa: E402

GLOSSES = {"rec-n1": ["MAL", "PANXA", "SI", "NO"], "rec-reject": ["_REBUIG"]}


@pytest.fixture(scope="module")
def trained(tmp_path_factory) -> Path:
    root = tmp_path_factory.mktemp("pont")
    synth.write(root / "data", GLOSSES, ["ada", "bru"], ["t1", "t2"], reps=6)
    assert train.main(["--data", str(root / "data"), "--out", str(root / "assets" / "model")]) == 0
    return root


def test_training_writes_model_and_report(trained: Path) -> None:
    model_dir = trained / "assets" / "model"
    for name in ("model.npz", "model.json", "report.md", "report.json"):
        assert (model_dir / name).is_file(), name
    assert "Deixant fora una persona" in (model_dir / "report.md").read_text(encoding="utf-8")


def test_classify_recognises_a_new_take(trained: Path) -> None:
    client = TestClient(create_app(data_dir=trained / "data", assets_dir=trained / "assets"))
    take = synth.make_take("PANXA", "rec-n1", "cai", "t9", np.random.default_rng(42))
    body = client.post("/api/classify", json={"frames": take["frames"], "video": take["video"]}).json()
    assert body["gloss"] == "PANXA"
    assert 0 <= body["confidence"] <= 1
    assert all(alt["gloss"] != "_REBUIG" for alt in body["alternatives"])
    assert client.get("/api/model").json()["trained"] is True


def test_rest_only_is_not_a_sign(trained: Path) -> None:
    client = TestClient(create_app(data_dir=trained / "data", assets_dir=trained / "assets"))
    take = synth.make_take("MAL", "rec-n1", "cai", "t9", np.random.default_rng(1))
    still = [dict(take["frames"][0], t=f["t"]) for f in take["frames"]]
    body = client.post("/api/classify", json={"frames": still, "video": take["video"]}).json()
    assert body["gloss"] is None
