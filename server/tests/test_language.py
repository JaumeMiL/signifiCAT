"""Lane C: language endpoints with a fake AINA client (no network), plus the offline demo."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import language_api
from app.aina import AinaClient, AinaError


class FakeAina(AinaClient):
    def __init__(self, replies: dict[str, str] | None = None, fail: bool = False) -> None:
        super().__init__(api_key="test", offline=False)
        self.replies = replies or {}
        self.fail = fail
        self.calls: list[list[dict]] = []

    def chat(self, model, messages, **kwargs):  # type: ignore[override]
        self.calls.append(messages)
        if self.fail:
            raise AinaError("down")
        return self.replies.get(messages[-1]["content"], "")

    def transcribe(self, audio, filename="audio.webm", content_type="audio/webm"):  # type: ignore[override]
        return "Espera aquí."

    def speech(self, text, voice=None, response_format="mp3"):  # type: ignore[override]
        return b"ID3fake"


def make(client: AinaClient, clips_dir: Path) -> TestClient:
    app = FastAPI()
    app.include_router(language_api.router(client, clips_dir))
    return TestClient(app)


@pytest.fixture
def clips(tmp_path: Path) -> Path:
    (tmp_path / "index.json").write_text(json.dumps({"clips": [{"gloss": "INFERMERA", "label": "INFERMERA"}], "letters": {}}))
    return tmp_path


def test_gloss2cat_uses_alia_with_labels_and_examples(clips: Path) -> None:
    fake = FakeAina({"SÍ AL·LÈRGIA PENICIL·LINA": "«Sí, tinc al·lèrgia a la penicil·lina»"})
    body = make(fake, clips).post("/api/gloss2cat", json={"glosses": ["SI", "ALLERGIA", "PENICILLINA"]}).json()
    assert body == {"text": "Sí, tinc al·lèrgia a la penicil·lina.", "engine": "alia-40b"}
    messages = fake.calls[0]
    assert messages[0]["role"] == "system" and "No afegeixis" in messages[0]["content"]
    assert len(messages) > 3  # few-shot examples from LSC-CARE


def test_gloss2cat_falls_back_to_demo_then_word_by_word(clips: Path) -> None:
    api = make(FakeAina(fail=True), clips)
    assert api.post("/api/gloss2cat", json={"glosses": ["HOLA", "MAL", "PANXA", "AHIR"]}).json() == {
        "text": "Hola, em fa mal la panxa des d'ahir.", "engine": "demo"}
    assert api.post("/api/gloss2cat", json={"glosses": ["PIT", "AVUI", "MOLT"]}).json()["engine"] == "fallback"


def test_gloss2cat_rejects_a_rambling_answer(clips: Path) -> None:
    fake = FakeAina({"NO": "No. " + "bla " * 80})
    body = make(fake, clips).post("/api/gloss2cat", json={"glosses": ["NO"]}).json()
    assert body["engine"] == "demo" and body["text"] == "No."


def test_cat2gloss_keeps_only_signs_the_avatar_has(clips: Path) -> None:
    text = "Espera aquí, ara ve el metge i la infermera. Prens paracetamol?"
    reply = json.dumps({"glosses": ["ESPERA", "AQUÍ", "ARA", "METGE", "INFERMERA", "VE", "TU", "PARACETAMOL", "PRENDRE", "DRAC"],
                        "spell": ["PARACETAMOL"]})
    fake = FakeAina({text: "Aquí tens: " + reply})
    body = make(fake, clips).post("/api/cat2gloss", json={"text": text}).json()
    ids = [g["id"] for g in body["glosses"]]
    assert ids == ["ESPERAR", "AQUI", "ARA", "METGE", "INFERMERA", "VENIR", "TU", "PARACETAMOL", "PRENDRE"]
    assert body["glosses"][1]["label"] == "AQUÍ"
    assert body["glosses"][7]["fingerspell"] is True
    assert body["unknown"] == ["DRAC"]
    assert body["engine"] == "alia-40b"
    # The prompt lists the avatar vocabulary, including lane B's clips.
    assert "INFERMERA" in fake.calls[0][0]["content"] and "METGE" in fake.calls[0][0]["content"]


def test_cat2gloss_demo_answer_when_the_api_is_down(clips: Path) -> None:
    body = make(FakeAina(fail=True), clips).post("/api/cat2gloss", json={"text": "Tens al·lèrgia a algun medicament?"}).json()
    assert [g["id"] for g in body["glosses"]] == ["TU", "ALLERGIA", "MEDICAMENT"]
    assert body["engine"] == "demo"


def test_offline_mode_never_calls_the_api(clips: Path) -> None:
    offline = AinaClient(api_key="x", offline=True)
    api = make(offline, clips)
    assert api.post("/api/gloss2cat", json={"glosses": ["SI", "ALLERGIA", "PENICILLINA"]}).json()["engine"] == "demo"
    assert api.post("/api/tts", json={"text": "Hola"}).status_code == 503
    assert offline.last == {}


def test_speech_endpoints(clips: Path) -> None:
    api = make(FakeAina(), clips)
    assert api.post("/api/stt", content=b"\x1aE\xdf\xa3", headers={"Content-Type": "audio/webm"}).json() == {
        "text": "Espera aquí.", "engine": "whisper-large-v3-ca"}
    response = api.post("/api/tts", json={"text": "Hola", "voice": "3"})
    assert response.status_code == 200 and response.headers["content-type"] == "audio/mpeg"
    assert api.post("/api/tts", json={"text": "Hola", "voice": "9"}).status_code == 422
