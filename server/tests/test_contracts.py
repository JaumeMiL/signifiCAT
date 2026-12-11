"""The endpoints the three lanes agreed on exist and answer in the agreed shape."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture
def client(tmp_path: Path) -> TestClient:
    return TestClient(create_app(data_dir=tmp_path, assets_dir=tmp_path))


def test_gloss_to_catalan_fallback_returns_readable_text(client: TestClient) -> None:
    body = client.post("/api/gloss2cat", json={"glosses": ["MAL", "PANXA", "AHIR"]}).json()
    assert body == {"text": "Em fa mal la panxa des d'ahir.", "engine": "demo"}
    body = client.post("/api/gloss2cat", json={"glosses": ["PIT", "AVUI"]}).json()
    assert body == {"text": "Pit avui.", "engine": "fallback"}


def test_catalan_to_gloss_fallback_keeps_known_words_in_order(client: TestClient) -> None:
    body = client.post("/api/cat2gloss", json={"text": "Tens al·lèrgia a algun medicament? Espera aquí."}).json()
    assert [gloss["id"] for gloss in body["glosses"]] == ["TU", "ALLERGIA", "MEDICAMENT", "ESPERAR", "AQUI"]
    assert body["glosses"][1]["label"] == "AL·LÈRGIA"
    assert "algun" in body["unknown"]
    assert body["engine"] == "fallback"


def test_unfinished_endpoints_say_so_instead_of_failing_silently(client: TestClient) -> None:
    frame = {"t": 0, "pose": None}
    assert client.post("/api/classify", json={"frames": [frame] * 5}).status_code == 503
    assert client.post("/api/stt", content=b"audio").status_code == 503  # offline in tests
    assert client.post("/api/tts", json={"text": "hola"}).status_code == 503
