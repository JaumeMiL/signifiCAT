"""Lane C: language endpoints with a fake AINA client (no network), plus the offline demo."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import language_api, lexicon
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
        content = messages[-1]["content"]
        if content.startswith("Frase:"):  # the synonyms call
            return self.replies.get("SINONIMS", "{}")
        return self.replies.get(content, "")

    def transcribe(self, audio, filename="audio.wav", content_type="audio/wav"):  # type: ignore[override]
        return "Espera aquí."

    def speech(self, text, voice=None, response_format="mp3"):  # type: ignore[override]
        return b"ID3fake"


@pytest.fixture
def dirs(tmp_path: Path) -> tuple[Path, Path]:
    clips = tmp_path / "clips"
    clips.mkdir()
    (clips / "index.json").write_text(json.dumps({"clips": [{"id": "commons-infermera", "label": "infermera", "source": "commons"}], "letters": {}}))
    words = ["drac", "maduixa", "cinema", "agradar", "jo", "anar", "demà"]
    lexicon.save({"signs": {lexicon.plain(w): {"label": w.upper(), "sources": [{"source": "mqdic", "ref": 1}]} for w in words}},
                 tmp_path / "signs.json")
    return clips, tmp_path / "signs.json"


def make(client: AinaClient, dirs: tuple[Path, Path]) -> TestClient:
    app = FastAPI()
    app.include_router(language_api.router(client, *dirs))
    return TestClient(app)


def test_gloss2cat_uses_alia_with_labels_and_examples(dirs) -> None:
    fake = FakeAina({"SÍ AL·LÈRGIA PENICIL·LINA": "«Sí, tinc al·lèrgia a la penicil·lina»"})
    body = make(fake, dirs).post("/api/gloss2cat", json={"glosses": ["SI", "ALLERGIA", "PENICILLINA"]}).json()
    assert body == {"text": "Sí, tinc al·lèrgia a la penicil·lina.", "engine": "alia-40b"}
    messages = fake.calls[0]
    assert messages[0]["role"] == "system" and "No afegeixis" in messages[0]["content"]
    assert "Context" not in messages[0]["content"]  # neutral by default
    assert len(messages) > 3  # few-shot examples from LSC-CARE


def test_context_is_optional_and_reaches_the_prompt(dirs) -> None:
    fake = FakeAina()
    make(fake, dirs).post("/api/gloss2cat", json={"glosses": ["HOLA"], "context": "una botiga de roba"})
    assert "Context de la conversa: una botiga de roba." in fake.calls[0][0]["content"]


def test_gloss2cat_falls_back_to_demo_then_word_by_word(dirs) -> None:
    api = make(FakeAina(fail=True), dirs)
    assert api.post("/api/gloss2cat", json={"glosses": ["HOLA", "MAL", "PANXA", "AHIR"]}).json() == {
        "text": "Hola, em fa mal la panxa des d'ahir.", "engine": "demo"}
    assert api.post("/api/gloss2cat", json={"glosses": ["PIT", "AVUI", "MOLT"]}).json()["engine"] == "fallback"


def test_gloss2cat_rejects_a_rambling_answer(dirs) -> None:
    fake = FakeAina({"NO": "No. " + "bla " * 80})
    body = make(fake, dirs).post("/api/gloss2cat", json={"glosses": ["NO"]}).json()
    assert body["engine"] == "demo" and body["text"] == "No."


def test_cat2gloss_matches_any_sign_of_the_dictionary(dirs) -> None:
    text = "Espera aquí, ara ve la infermera. Prens paracetamol? No m'agraden les maduixes ni els dracs."
    reply = json.dumps({"glosses": ["ESPERA", "AQUÍ", "ARA", "INFERMERA", "VE", "TU", "PARACETAMOL", "PRENDRE",
                                    "JO", "MADUIXES", "DRACS", "AGRADAR", "NO", "XERRAMECA"], "spell": ["PARACETAMOL"]})
    fake = FakeAina({text: "Aquí tens: " + reply})
    body = make(fake, dirs).post("/api/cat2gloss", json={"text": text}).json()
    tokens = {g["label"]: g for g in body["glosses"]}
    assert [g["id"] for g in body["glosses"][:6]] == ["ESPERAR", "AQUI", "ARA", "commons-infermera", "VENIR", "TU"]
    assert tokens["PARACETAMOL"]["fingerspell"] is True
    assert tokens["MADUIXA"]["fingerspell"] is False and tokens["DRAC"]["fingerspell"] is False  # plural -> dictionary
    assert tokens["XERRAMECA"]["fingerspell"] is True
    assert body["unknown"] == ["PARACETAMOL", "XERRAMECA"]
    assert body["engine"] == "alia-40b"
    # No closed vocabulary in the prompt: the model writes glosses freely.
    assert "Només pots fer servir" not in fake.calls[0][0]["content"]


def test_cat2gloss_demo_answer_when_the_api_is_down(dirs) -> None:
    body = make(FakeAina(fail=True), dirs).post("/api/cat2gloss", json={"text": "Tens al·lèrgia a algun medicament?"}).json()
    assert [g["id"] for g in body["glosses"]] == ["TU", "ALLERGIA", "MEDICAMENT"]
    assert body["engine"] == "demo"


def test_cat2gloss_word_by_word_uses_the_dictionary(dirs) -> None:
    body = make(AinaClient(api_key="x", offline=True), dirs).post("/api/cat2gloss", json={"text": "Demà anar cinema"}).json()
    assert [g["label"] for g in body["glosses"]] == ["DEMÀ", "ANAR", "CINEMA"]
    assert body["engine"] == "fallback"


def test_offline_mode_never_calls_the_api(dirs) -> None:
    offline = AinaClient(api_key="x", offline=True)
    api = make(offline, dirs)
    assert api.post("/api/gloss2cat", json={"glosses": ["SI", "ALLERGIA", "PENICILLINA"]}).json()["engine"] == "demo"
    assert api.post("/api/tts", json={"text": "Hola"}).status_code == 503
    assert offline.last == {}
    assert api.get("/api/language/status").json()["dictionary"] == 7


def test_speech_endpoints(dirs) -> None:
    api = make(FakeAina(), dirs)
    assert api.post("/api/stt", content=b"RIFF....WAVE", headers={"Content-Type": "audio/wav"}).json() == {
        "text": "Espera aquí.", "engine": "whisper-large-v3-ca"}
    response = api.post("/api/tts", json={"text": "Hola", "voice": "3"})
    assert response.status_code == 200 and response.headers["content-type"] == "audio/mpeg"
    assert api.post("/api/tts", json={"text": "Hola", "voice": "9"}).status_code == 422


def test_cat2gloss_fixes_spelling_slips_and_joins_multiword_signs(dirs) -> None:
    clips, signs_file = dirs
    lexicon.save({"signs": {lexicon.plain(w): {"label": w.upper(), "sources": []} for w in ["bon dia", "al·lèrgia", "dia"]}}, signs_file)
    text = "Bon dia, tens al·lèrgia?"
    fake = FakeAina({text: json.dumps({"glosses": ["BON", "DIA", "TU", "ALERGIA", "TENIR"], "spell": []})})
    body = make(fake, dirs).post("/api/cat2gloss", json={"text": text}).json()
    assert [g["label"] for g in body["glosses"]] == ["BON DIA", "TU", "AL·LÈRGIA", "TENIR"]
    assert [g["fingerspell"] for g in body["glosses"]] == [False, False, False, True]
    # The prompt offers the dictionary signs close to the sentence's words.
    system = fake.calls[0][0]["content"]
    assert "BON DIA" in system and "AL·LÈRGIA" in system


def test_demo_script_answers_with_ids_or_labels(dirs) -> None:
    api = make(FakeAina(fail=True), dirs)
    for glosses in (["SI", "ALLERGIA", "PENICILLINA"], ["SÍ", "AL·LÈRGIA", "PENICIL·LINA"]):
        assert api.post("/api/gloss2cat", json={"glosses": glosses}).json() == {
            "text": "Sí, tinc al·lèrgia a la penicil·lina.", "engine": "demo"}
    body = api.post("/api/cat2gloss", json={"text": "D'acord, no et donarem penicil·lina. Espera aquí, ara ve el metge."}).json()
    assert body["engine"] == "demo"
    assert [g["label"] for g in body["glosses"]][:2] == ["D'ACORD", "PENICIL·LINA"]
    assert body["glosses"][1]["fingerspell"] is True


def test_cat2gloss_looks_for_synonyms_before_spelling(dirs) -> None:
    clips, signs_file = dirs
    lexicon.save({"signs": {lexicon.plain(w): {"label": w.upper(), "sources": []}
                            for w in ["preu", "samarreta", "quant", "fer", "prova"]}}, signs_file)
    text = "Quant costa aquesta samarreta, Marta?"
    fake = FakeAina({
        text: json.dumps({"glosses": ["SAMARRETA", "QUANT", "COSTAR", "MARTA"], "spell": ["MARTA"]}),
        "SINONIMS": json.dumps({"COSTAR": ["VALER", "PREU"]}),
    })
    body = make(fake, dirs).post("/api/cat2gloss", json={"text": text}).json()
    assert [g["label"] for g in body["glosses"]] == ["SAMARRETA", "QUANT", "PREU", "MARTA"]
    assert body["glosses"][2]["for"] == "COSTAR"
    assert body["unknown"] == ["MARTA"]  # a name is spelled, not replaced
    synonyms_call = fake.calls[1]
    assert "COSTAR" in synonyms_call[-1]["content"] and "MARTA" not in synonyms_call[-1]["content"]


def test_cat2gloss_keeps_spelling_when_no_synonym_has_a_sign(dirs) -> None:
    text = "Prens xarop?"
    fake = FakeAina({text: json.dumps({"glosses": ["TU", "XAROP", "PRENDRE"], "spell": []}),
                     "SINONIMS": json.dumps({"XAROP": ["ELIXIR", "LIQUID DOLC"]})})
    body = make(fake, dirs).post("/api/cat2gloss", json={"text": text}).json()
    assert [g["label"] for g in body["glosses"]] == ["TU", "XAROP", "PRENDRE"]
    assert body["glosses"][1]["fingerspell"] is True and body["unknown"] == ["XAROP"]


def test_cat2gloss_skips_the_synonyms_call_when_everything_has_a_sign(dirs) -> None:
    text = "Espera aquí."
    fake = FakeAina({text: json.dumps({"glosses": ["ESPERAR", "AQUÍ"], "spell": []})})
    make(fake, dirs).post("/api/cat2gloss", json={"text": text})
    assert len(fake.calls) == 1


def test_cat2gloss_signs_dictionary_words_even_if_the_model_wanted_to_spell_them(dirs) -> None:
    text = "Vols un cafè amb llet, Marta?"
    _, signs_file = dirs
    lexicon.save({"signs": {lexicon.plain(w): {"label": w.upper(), "sources": []} for w in ["cafè", "llet", "voler"]}}, signs_file)
    fake = FakeAina({text: json.dumps({"glosses": ["TU", "CAFÈ", "LLET", "MARTA", "VOLER"], "spell": ["CAFÈ", "LLET", "MARTA"]})})
    body = make(fake, dirs).post("/api/cat2gloss", json={"text": text}).json()
    assert [(g["label"], g["fingerspell"]) for g in body["glosses"]] == [
        ("TU", False), ("CAFÈ", False), ("LLET", False), ("MARTA", True), ("VOLER", False)]


def test_cat2gloss_drops_function_words_without_a_sign(dirs) -> None:
    text = "Pots pagar amb targeta."
    _, signs_file = dirs
    lexicon.save({"signs": {lexicon.plain(w): {"label": w.upper(), "sources": []} for w in ["pagar", "targeta", "poder"]}}, signs_file)
    fake = FakeAina({text: json.dumps({"glosses": ["TU", "TARGETA", "AMB", "PAGAR", "PODER"], "spell": []})})
    body = make(fake, dirs).post("/api/cat2gloss", json={"text": text}).json()
    assert [g["label"] for g in body["glosses"]] == ["TU", "TARGETA", "PAGAR", "PODER"]
    assert body["unknown"] == []


@pytest.mark.parametrize(
    ("text", "kind"),
    [
        ("Espera aquí, ara ve el metge.", "statement"),
        ("Em fa mal el cap.", "statement"),
        ("Tens al·lèrgia a algun medicament?", "yesno"),
        ("On et fa mal?", "wh"),
        ("Com et dius?", "wh"),
        ("Per què has vingut?", "wh"),
        ("Quants anys tens?", "wh"),
        ("No m'agrada el peix.", "negation"),
        ("D'acord, no et donarem penicil·lina.", "negation"),
        ("Felicitats pel teu aniversari!", "exclamation"),
    ],
)
def test_sentence_kind(text: str, kind: str) -> None:
    assert language_api.sentence_kind(text) == kind


def test_cat2gloss_says_the_sentence_kind_and_status_counts_coverage(dirs) -> None:
    api = make(AinaClient(api_key="x", offline=True), dirs)
    body = api.post("/api/cat2gloss", json={"text": "Tens al·lèrgia a algun medicament?"}).json()
    assert body["sentence"] == "yesno"
    api.post("/api/cat2gloss", json={"text": "Demà anar cinema"})
    coverage = api.get("/api/language/status").json()["coverage"]
    assert coverage["sentences"] == 2 and coverage["glosses"] >= 5 and coverage["spelledShare"] is not None
