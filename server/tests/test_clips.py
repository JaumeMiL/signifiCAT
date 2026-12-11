import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app


def test_clip_index_is_empty_without_data(tmp_path: Path) -> None:
    client = TestClient(create_app(data_dir=tmp_path, assets_dir=tmp_path))
    assert client.get("/api/clips").json() == {"clips": [], "lookup": {}, "letters": {}}


def test_serves_index_and_clip(tmp_path: Path) -> None:
    folder = tmp_path / "clips" / "wikisign"
    folder.mkdir(parents=True)
    clip = {"id": "ARA", "label": "Ara", "source": "wikisign", "fps": 30, "durationMs": 100, "frames": []}
    (folder / "ARA.json").write_text(json.dumps(clip), encoding="utf-8")
    index = {"clips": [{"id": "ARA", "label": "Ara", "source": "wikisign"}], "letters": {}}
    (tmp_path / "clips" / "index.json").write_text(json.dumps(index), encoding="utf-8")

    client = TestClient(create_app(data_dir=tmp_path, assets_dir=tmp_path))
    assert client.get("/api/clips").json() == index
    assert client.get("/api/clips/wikisign/ARA").json()["label"] == "Ara"
    assert client.get("/api/clips/wikisign/MISSING").status_code == 404


def test_clip_identifiers_cannot_leave_the_folder(tmp_path: Path) -> None:
    (tmp_path / "secret.json").write_text("{}", encoding="utf-8")
    client = TestClient(create_app(data_dir=tmp_path, assets_dir=tmp_path))
    assert client.get("/api/clips/wikisign/..%2F..%2Fsecret").status_code in (404, 422)
    assert client.get("/api/clips/..%2F../secret").status_code in (404, 422)


def test_serves_clips_kept_out_of_git(tmp_path: Path) -> None:
    folder = tmp_path / "data" / "clips" / "mqdic"
    folder.mkdir(parents=True)
    (folder / "HOLA.json").write_text(json.dumps({"id": "HOLA", "label": "HOLA"}), encoding="utf-8")
    client = TestClient(create_app(data_dir=tmp_path / "data", assets_dir=tmp_path / "assets"))
    assert client.get("/api/clips/mqdic/HOLA").json()["label"] == "HOLA"
