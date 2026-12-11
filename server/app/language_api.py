"""Language steps backed by the Aina Kit: gloss <-> Catalan, speech in, speech out. Lane C.

Contract (see docs/PARALLEL.md):

    POST /api/gloss2cat  {"glosses": ["MAL", "PANXA", "AHIR"]}
        -> {"text": "Em fa mal la panxa des d'ahir.", "engine": "alia-40b" | "demo" | "fallback"}

    POST /api/cat2gloss  {"text": "Tens al·lèrgia a algun medicament?"}
        -> {"glosses": [{"id": "TU", "label": "TU"}, ...], "unknown": ["algun"],
            "engine": "alia-40b" | "demo" | "fallback"}
        A gloss with "fingerspell": true has no sign: the avatar spells its label.

    POST /api/stt  (audio body, any type Whisper accepts)   -> {"text": "...", "engine": "whisper-large-v3-ca"}
    POST /api/tts  {"text": "...", "voice": "2"}            -> audio/mpeg (Matxa)
    GET  /api/language/status                               -> API reachable, last latencies

Models (AINA Hack API): ALIA-40B for both translation directions, Whisper Large v3
ca for speech in, Matxa for speech out. Each language call has a fallback that needs
no network: first the demo answers in server/prompts/demo.json, then a word-by-word
version. The demo works even with PONT_OFFLINE=1.
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .aina import AinaClient, AinaError, load_env

REPO_ROOT = Path(__file__).resolve().parents[2]
PROMPTS = Path(__file__).resolve().parents[1] / "prompts"
CHAT_MODEL = "alia-40b"
MAX_PROMPT_GLOSSES = 500


class GlossesIn(BaseModel):
    glosses: list[str] = Field(min_length=1, max_length=40)


class TextIn(BaseModel):
    text: str = Field(min_length=1, max_length=600)


class SpeechIn(TextIn):
    voice: str | None = Field(default=None, pattern=r"^[0-7]$")


def _plain(text: str) -> str:
    stripped = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "", stripped.lower())


def _vocab_sets() -> list[dict]:
    return json.loads((REPO_ROOT / "shared" / "vocab.json").read_text(encoding="utf-8"))["sets"]


def _vocabulary() -> dict[str, dict]:
    """Every gloss of shared/vocab.json, indexed by its label without accents or punctuation."""
    glosses: dict[str, dict] = {}
    for group in _vocab_sets():
        for gloss in group["glosses"]:
            glosses.setdefault(_plain(gloss["label"]), {"id": gloss["id"], "label": gloss["label"]})
    return glosses


def _avatar_vocabulary(clips_dir: Path) -> dict[str, dict]:
    """What the avatar can sign: the avatar sets of vocab.json plus every clip lane B has published."""
    signs: dict[str, dict] = {}
    for group in _vocab_sets():
        if group.get("purpose") == "avatar":
            for gloss in group["glosses"]:
                signs.setdefault(gloss["id"], {"id": gloss["id"], "label": gloss["label"]})
    index = clips_dir / "index.json"
    if index.is_file():
        try:
            clips = json.loads(index.read_text(encoding="utf-8")).get("clips", [])
        except ValueError:
            clips = []
        for clip in clips:
            if isinstance(clip, str):
                gloss_id, label = clip, clip
            elif isinstance(clip, dict):
                gloss_id = clip.get("gloss") or clip.get("id")
                label = clip.get("label") or gloss_id
            else:
                continue
            if gloss_id and not str(gloss_id).startswith("_"):
                signs.setdefault(str(gloss_id), {"id": str(gloss_id), "label": str(label)})
    return signs


# Imperatives and other forms the model sometimes writes instead of the infinitive.
_ALIASES = {"SEU": "SEURE", "ESPERA": "ESPERAR", "ESPERI": "ESPERAR", "VE": "VENIR", "VINDRA": "VENIR",
            "PREN": "PRENDRE", "PRENS": "PRENDRE", "SEGUI": "SEURE", "TENS": "TU", "ET": "TU"}


def _match_sign(token: str, signs: dict[str, dict], by_plain: dict[str, str]) -> dict | None:
    """Maps a gloss written by the model to one the avatar has, tolerating accents and verb forms."""
    if token in signs:
        return signs[token]
    plain = _plain(token)
    if plain in by_plain:
        return signs[by_plain[plain]]
    alias = _ALIASES.get(plain.upper())
    if alias and alias in signs:
        return signs[alias]
    if len(plain) >= 4:
        candidates = [gid for p, gid in by_plain.items() if p.startswith(plain) and len(p) - len(plain) <= 2]
        if len(candidates) == 1:
            return signs[candidates[0]]
    return None


def _parse_json_object(text: str) -> dict:
    match = re.search(r"\{.*\}", text, flags=re.S)
    if not match:
        raise ValueError("no JSON object")
    return json.loads(match.group(0))


def _clean_sentence(text: str) -> str:
    line = text.strip().splitlines()[0].strip() if text.strip() else ""
    line = line.strip('"«»“”').strip()
    if line and line[-1] not in ".?!…":
        line += "."
    return line


def _spell_token(word: str) -> dict:
    label = word.upper()
    return {"id": _plain(word).upper() or label, "label": label, "fingerspell": True}


def router(client: AinaClient | None = None, clips_dir: Path | None = None) -> APIRouter:
    if client is None:
        load_env()
        client = AinaClient()
    if clips_dir is None:
        clips_dir = Path(os.environ.get("PONT_ASSETS_DIR", REPO_ROOT / "assets")) / "clips"

    api = APIRouter(prefix="/api", tags=["language"])
    vocabulary = _vocabulary()
    labels = {entry["id"]: entry["label"] for entry in vocabulary.values()}
    gloss2cat_system = (PROMPTS / "gloss2cat.md").read_text(encoding="utf-8").strip()
    cat2gloss_system = (PROMPTS / "cat2gloss.md").read_text(encoding="utf-8").strip()
    examples = json.loads((PROMPTS / "examples.json").read_text(encoding="utf-8"))
    demo = json.loads((PROMPTS / "demo.json").read_text(encoding="utf-8"))

    # --- glosses -> Catalan ---------------------------------------------------------
    def gloss_messages(glosses: list[str]) -> list[dict]:
        messages = [{"role": "system", "content": gloss2cat_system}]
        for source, target in examples["gloss2cat"]:
            messages += [{"role": "user", "content": source}, {"role": "assistant", "content": target}]
        messages.append({"role": "user", "content": " ".join(labels.get(g, g) for g in glosses)})
        return messages

    def word_by_word(glosses: list[str]) -> str:
        text = " ".join(labels.get(gloss, gloss).lower() for gloss in glosses)
        return text[:1].upper() + text[1:] + "."

    @api.post("/gloss2cat")
    def gloss_to_catalan(request: GlossesIn) -> dict:
        glosses = [g.strip() for g in request.glosses if g.strip()]
        if client.available:
            try:
                text = _clean_sentence(client.chat(CHAT_MODEL, gloss_messages(glosses), max_tokens=200))
                if text and len(text) <= 60 + 40 * len(glosses):
                    return {"text": text, "engine": CHAT_MODEL}
            except AinaError:
                pass
        canned = demo["gloss2cat"].get(" ".join(g.upper() for g in glosses))
        if canned:
            return {"text": canned, "engine": "demo"}
        return {"text": word_by_word(glosses), "engine": "fallback"}

    # --- Catalan -> glosses -----------------------------------------------------------
    def sign_vocabulary(text: str) -> dict[str, dict]:
        signs = _avatar_vocabulary(clips_dir)
        if len(signs) <= MAX_PROMPT_GLOSSES:
            return signs
        # A large clip library does not fit the prompt: keep the core signs and those close to the sentence's words.
        words = {_plain(w)[:4] for w in re.findall(r"[^\W\d_]+", text) if len(_plain(w)) >= 2}
        core = {g["id"] for s in _vocab_sets() if s.get("purpose") == "avatar" for g in s["glosses"]}
        return {gid: g for gid, g in signs.items() if gid in core or _plain(g["label"])[:4] in words}

    def to_tokens(raw: dict, signs: dict[str, dict], text: str) -> tuple[list[dict], list[str]]:
        by_plain = {_plain(g["label"]): gid for gid, g in signs.items()}
        by_plain.update({_plain(gid): gid for gid in signs})
        spell = {_plain(str(w)) for w in raw.get("spell", []) if str(w).strip()}
        sentence_words = {_plain(w) for w in re.findall(r"[^\W\d_]+(?:[·'’-][^\W\d_]+)*", text)}
        tokens, unknown = [], []
        for item in raw.get("glosses", []):
            word = str(item).strip()
            if not word:
                continue
            sign = _match_sign(word, signs, by_plain)
            if sign:
                tokens.append({"id": sign["id"], "label": sign["label"]})
            elif _plain(word) in spell or _plain(word) in sentence_words:
                tokens.append(_spell_token(word))
            else:
                unknown.append(word)
        return tokens, unknown

    def offline_glosses(text: str) -> tuple[list[dict], list[str]]:
        signs = _avatar_vocabulary(clips_dir)
        by_plain = {_plain(g["label"]): gid for gid, g in signs.items()}
        tokens, unknown = [], []
        for word in re.findall(r"[^\W\d_]+(?:[·'’-][^\W\d_]+)*", text):
            entry = vocabulary.get(_plain(word))
            sign = signs.get(entry["id"]) if entry else _match_sign(word, signs, by_plain)
            if entry and not sign:
                sign = entry
            if sign:
                tokens.append({"id": sign["id"], "label": sign["label"]})
            else:
                unknown.append(word)
        return tokens, unknown

    @api.post("/cat2gloss")
    def catalan_to_gloss(request: TextIn) -> dict:
        text = request.text.strip()
        if client.available:
            signs = sign_vocabulary(text)
            system = cat2gloss_system.format(vocabulary=" ".join(sorted(signs)))
            messages = [{"role": "system", "content": system}]
            for source, target in examples["cat2gloss"]:
                messages += [{"role": "user", "content": source},
                             {"role": "assistant", "content": json.dumps(target, ensure_ascii=False)}]
            messages.append({"role": "user", "content": text})
            try:
                raw = _parse_json_object(client.chat(CHAT_MODEL, messages, max_tokens=300))
                tokens, unknown = to_tokens(raw, signs, text)
                if tokens:
                    return {"glosses": tokens, "unknown": unknown, "engine": CHAT_MODEL}
            except (AinaError, ValueError):
                pass
        canned = demo["cat2gloss"].get(_plain(text))
        if canned:
            signs = {**{e["id"]: e for e in vocabulary.values()}, **_avatar_vocabulary(clips_dir)}
            return {"glosses": [signs.get(g, {"id": g, "label": g}) for g in canned], "unknown": [], "engine": "demo"}
        tokens, unknown = offline_glosses(text)
        return {"glosses": tokens, "unknown": unknown, "engine": "fallback"}

    # --- Speech ----------------------------------------------------------------------
    @api.post("/stt")
    async def speech_to_text(request: Request) -> dict:
        audio = await request.body()
        if not audio:
            raise HTTPException(status_code=422, detail="empty audio")
        if not client.available:
            raise HTTPException(status_code=503, detail="speech recognition needs the AINA API (offline)")
        content_type = request.headers.get("content-type", "audio/webm").split(";")[0]
        extension = {"audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "audio/mpeg": "mp3",
                     "audio/mp4": "m4a"}.get(content_type, "webm")
        try:
            text = client.transcribe(audio, filename=f"audio.{extension}", content_type=content_type)
        except AinaError as error:
            raise HTTPException(status_code=502, detail=str(error)) from error
        return {"text": text, "engine": "whisper-large-v3-ca"}

    @api.post("/tts")
    def text_to_speech(request: SpeechIn) -> Response:
        if not client.available:
            raise HTTPException(status_code=503, detail="speech synthesis needs the AINA API (offline)")
        try:
            audio = client.speech(request.text, voice=request.voice)
        except AinaError as error:
            raise HTTPException(status_code=502, detail=str(error)) from error
        return Response(content=audio, media_type="audio/mpeg")

    @api.get("/language/status")
    def status() -> dict:
        return {"online": client.available, "chatModel": CHAT_MODEL, "voice": client.voice, "last": client.last}

    return api
