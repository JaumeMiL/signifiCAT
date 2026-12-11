"""Live round trip of the voice path: Matxa says a sentence, /api/stt (Whisper) must hear it back.

Skipped unless PONT_LIVE=1 and server/.env has AINA_API_KEY: it spends 2 of the team's
60 requests per minute. Run it with:

    cd server; $env:PONT_LIVE=1; uv run pytest -q tests/test_speech_live.py
"""

from __future__ import annotations

import os
import re
import unicodedata

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import language_api
from app.aina import AinaClient, load_env

SENTENCES = [
    "Tens al·lèrgia a algun medicament?",
    "Espera aquí, ara ve el metge.",
]


def _words(text: str) -> set[str]:
    plain = unicodedata.normalize("NFKD", text.lower()).encode("ascii", "ignore").decode()
    return set(re.findall(r"[a-z]+", plain))


@pytest.fixture
def live_client(monkeypatch: pytest.MonkeyPatch) -> AinaClient:
    if os.environ.get("PONT_LIVE") != "1":
        pytest.skip("live test: set PONT_LIVE=1 to call the AINA API")
    monkeypatch.delenv("PONT_OFFLINE", raising=False)  # conftest forces offline for every other test
    load_env()
    if not os.environ.get("AINA_API_KEY"):
        pytest.skip("no AINA_API_KEY in server/.env")
    return AinaClient(offline=False)


@pytest.mark.parametrize("sentence", SENTENCES)
def test_matxa_voice_comes_back_as_the_same_text(live_client: AinaClient, sentence: str, tmp_path) -> None:
    app = FastAPI()
    app.include_router(language_api.router(live_client, tmp_path, tmp_path / "signs.json"))
    api = TestClient(app)

    audio = api.post("/api/tts", json={"text": sentence})
    assert audio.status_code == 200, audio.text
    assert len(audio.content) > 1000

    heard = api.post("/api/stt", content=audio.content, headers={"Content-Type": "audio/mpeg"})
    assert heard.status_code == 200, heard.text
    body = heard.json()
    assert body["engine"] == "whisper-large-v3-ca"
    expected, got = _words(sentence), _words(body["text"])
    # Whisper may write "al·lèrgia" or "alèrgia": most words must come back, not all.
    assert len(expected & got) >= 0.7 * len(expected), (sentence, body["text"])
