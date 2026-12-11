"""Language steps backed by the Aina Kit: gloss <-> Catalan, speech in, speech out. Lane C.

Contract (see docs/PARALLEL.md):

    POST /api/gloss2cat  {"glosses": ["MAL", "PANXA", "AHIR"]}
        -> {"text": "Em fa mal la panxa des d'ahir.", "engine": "salamandra" | "fallback"}

    POST /api/cat2gloss  {"text": "Tens al·lèrgia a algun medicament?"}
        -> {"glosses": [{"id": "TU", "label": "TU"}, ...], "unknown": ["algun"],
            "engine": "salamandra" | "fallback"}

    POST /api/stt  (audio body)            -> {"text": "..."}
    POST /api/tts  {"text": "..."}         -> audio

The fallbacks below need no network. They keep the other lanes and the demo
working when the hackathon API is slow or down.
"""

from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

REPO_ROOT = Path(__file__).resolve().parents[2]


class GlossesIn(BaseModel):
    glosses: list[str] = Field(min_length=1, max_length=40)


class TextIn(BaseModel):
    text: str = Field(min_length=1, max_length=600)


def _plain(text: str) -> str:
    stripped = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "", stripped.lower())


def _vocabulary() -> dict[str, dict]:
    """Every gloss of shared/vocab.json, indexed by its label without accents or punctuation."""
    vocab = json.loads((REPO_ROOT / "shared" / "vocab.json").read_text(encoding="utf-8"))
    glosses: dict[str, dict] = {}
    for group in vocab["sets"]:
        for gloss in group["glosses"]:
            glosses.setdefault(_plain(gloss["label"]), {"id": gloss["id"], "label": gloss["label"]})
    return glosses


def router() -> APIRouter:
    api = APIRouter(prefix="/api", tags=["language"])
    vocabulary = _vocabulary()
    labels = {entry["id"]: entry["label"] for entry in vocabulary.values()}

    @api.post("/gloss2cat")
    def gloss_to_catalan(request: GlossesIn) -> dict:
        words = [labels.get(gloss, gloss).lower() for gloss in request.glosses]
        text = " ".join(words)
        return {"text": text[:1].upper() + text[1:] + ".", "engine": "fallback"}

    @api.post("/cat2gloss")
    def catalan_to_gloss(request: TextIn) -> dict:
        glosses, unknown = [], []
        for word in re.findall(r"[^\W\d_]+(?:[·'’-][^\W\d_]+)*", request.text):
            entry = vocabulary.get(_plain(word))
            if entry:
                glosses.append(entry)
            else:
                unknown.append(word)
        return {"glosses": glosses, "unknown": unknown, "engine": "fallback"}

    @api.post("/stt")
    def speech_to_text() -> dict:
        raise HTTPException(status_code=503, detail="speech recognition is not connected yet")

    @api.post("/tts")
    def text_to_speech(_request: TextIn) -> dict:
        raise HTTPException(status_code=503, detail="speech synthesis is not connected yet")

    return api
