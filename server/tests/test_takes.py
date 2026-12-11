from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


def make_take(**overrides) -> dict:
    hand = [[0.5, 0.5, 0.0]] * 21
    pose = [[0.5, 0.5, 0.0, 0.9]] * 25
    take = {
        "version": 1,
        "set": "rec-n1",
        "gloss": "MAL",
        "signer": "ada",
        "session": "t1",
        "source": "camera",
        "cueMs": 400,
        "fps": 30,
        "video": {"width": 1280, "height": 720},
        "frames": [
            {"t": i * 33.3, "pose": pose, "poseWorld": None, "right": hand, "left": None}
            for i in range(10)
        ],
    }
    take.update(overrides)
    return take


@pytest.fixture
def client(tmp_path: Path) -> TestClient:
    return TestClient(create_app(data_dir=tmp_path, allow_mock=False))


def test_save_list_load_delete_roundtrip(client: TestClient, tmp_path: Path) -> None:
    saved = client.post("/api/takes", json=make_take())
    assert saved.status_code == 201
    key = saved.json()
    assert key["gloss"] == "MAL" and key["signer"] == "ada"

    listed = client.get("/api/takes", params={"gloss": "MAL"}).json()
    assert [k["id"] for k in listed] == [key["id"]]

    url = f"/api/takes/{key['set']}/{key['gloss']}/{key['signer']}/{key['session']}/{key['id']}"
    loaded = client.get(url).json()
    assert len(loaded["frames"]) == 10
    assert loaded["frames"][0]["right"][0] == [0.5, 0.5, 0.0]
    assert "createdAt" in loaded

    assert client.delete(url).status_code == 204
    assert client.get(url).status_code == 404
    assert client.get("/api/takes").json() == []
    # Deleting keeps the file recoverable.
    assert len(list((tmp_path / "trash").rglob("*.json"))) == 1


def test_summary_counts_per_group(client: TestClient) -> None:
    for _ in range(3):
        client.post("/api/takes", json=make_take())
    client.post("/api/takes", json=make_take(session="t2"))
    client.post("/api/takes", json=make_take(gloss="PANXA", signer="bo"))

    summary = client.get("/api/takes/summary").json()
    assert {"set": "rec-n1", "gloss": "MAL", "signer": "ada", "session": "t1", "count": 3} in summary
    assert {"set": "rec-n1", "gloss": "MAL", "signer": "ada", "session": "t2", "count": 1} in summary
    assert {"set": "rec-n1", "gloss": "PANXA", "signer": "bo", "session": "t1", "count": 1} in summary


@pytest.mark.parametrize("field", ["set", "gloss", "signer", "session"])
def test_rejects_path_traversal_in_identifiers(client: TestClient, tmp_path: Path, field: str) -> None:
    response = client.post("/api/takes", json=make_take(**{field: "../evil"}))
    assert response.status_code == 422
    assert not list(tmp_path.rglob("*.json"))


def test_rejects_too_few_frames(client: TestClient) -> None:
    take = make_take()
    take["frames"] = take["frames"][:2]
    assert client.post("/api/takes", json=take).status_code == 422


def test_mock_takes_refused_unless_enabled(tmp_path: Path) -> None:
    strict = TestClient(create_app(data_dir=tmp_path / "a", allow_mock=False))
    assert strict.post("/api/takes", json=make_take(source="mock")).status_code == 409
    assert strict.get("/api/takes").json() == []

    lenient = TestClient(create_app(data_dir=tmp_path / "b", allow_mock=True))
    assert lenient.post("/api/takes", json=make_take(source="mock")).status_code == 201
