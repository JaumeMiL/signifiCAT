"""Language steps backed by the Aina Kit: gloss <-> Catalan, speech in, speech out. Lane C.

Contract (see docs/PARALLEL.md):

    POST /api/gloss2cat  {"glosses": ["MAL", "PANXA", "AHIR"], "context"?: "urgències d'un hospital"}
        -> {"text": "Em fa mal la panxa des d'ahir.", "engine": "alia-40b" | "demo" | "fallback"}

    POST /api/cat2gloss  {"text": "Tens al·lèrgia a algun medicament?", "context"?: "..."}
        -> {"glosses": [{"id": "TU", "label": "TU", "fingerspell": false}, ...],
            "unknown": ["IBUPROFEN"], "engine": "alia-40b" | "demo" | "fallback"}
        Not limited to a fixed list: every gloss is matched against the whole sign dictionary
        (lane B's clips first, then server/lexicon/signs.json). "fingerspell": true means no
        known sign: the avatar spells the label. "unknown" lists those words.

    POST /api/stt  (audio body, WAV/MP3/OGG)               -> {"text": "...", "engine": "whisper-large-v3-ca"}
    POST /api/tts  {"text": "...", "voice"?: "0".."7"}      -> audio/mpeg (Matxa)
    GET  /api/language/status                               -> API reachable, dictionary size, last latencies

"context" is optional and free text (a hospital, a shop, a school...). Without it the
translation is neutral. Models: ALIA-40B both ways, Whisper Large v3 ca, Matxa.
Every language call has a network-free fallback: the demo answers in
server/prompts/demo.json, then a word-by-word version. PONT_OFFLINE=1 forces them.
"""

from __future__ import annotations

import difflib
import json
import os
import re
import threading
import unicodedata
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from . import lexicon
from .aina import AinaClient, AinaError, load_env

REPO_ROOT = Path(__file__).resolve().parents[2]
PROMPTS = Path(__file__).resolve().parents[1] / "prompts"
CHAT_MODEL = "alia-40b"
WORD = re.compile(r"[^\W\d_]+(?:[·'’-][^\W\d_]+)*")


class GlossesIn(BaseModel):
    glosses: list[str] = Field(min_length=1, max_length=40)
    context: str | None = Field(default=None, max_length=200)


class TextIn(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    context: str | None = Field(default=None, max_length=200)


class SpeechIn(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    voice: str | None = Field(default=None, pattern=r"^[0-7]$")


_plain = lexicon.plain


def _vocab_sets() -> list[dict]:
    return json.loads((REPO_ROOT / "shared" / "vocab.json").read_text(encoding="utf-8"))["sets"]


def _vocabulary() -> dict[str, dict]:
    """Every gloss of shared/vocab.json, indexed by its label without accents or punctuation."""
    glosses: dict[str, dict] = {}
    for group in _vocab_sets():
        for gloss in group["glosses"]:
            glosses.setdefault(_plain(gloss["label"]), {"id": gloss["id"], "label": gloss["label"]})
    return glosses


def _clips(clips_dir: Path) -> dict[str, dict]:
    """Lane B's clips by plain label: these the avatar can sign for sure."""
    index = clips_dir / "index.json"
    if not index.is_file():
        return {}
    try:
        clips = json.loads(index.read_text(encoding="utf-8")).get("clips", [])
    except ValueError:
        return {}
    found: dict[str, dict] = {}
    for clip in clips:
        if isinstance(clip, str):
            clip = {"id": clip, "label": clip}
        if not isinstance(clip, dict):
            continue
        gloss_id = clip.get("gloss") or clip.get("id")
        label = clip.get("label") or gloss_id
        # Single letters are for fingerspelling, not words: "a" in a sentence is not the sign A.
        if gloss_id and not str(gloss_id).startswith("_") and len(_plain(str(label))) > 1:
            found.setdefault(_plain(str(label)), {"id": str(gloss_id), "label": str(label).upper()})
            found.setdefault(_plain(str(gloss_id)), {"id": str(gloss_id), "label": str(label).upper()})
    return found


# Forms the model sometimes writes instead of the dictionary form.
_ALIASES = {"seu": "seure", "espera": "esperar", "esperi": "esperar", "ve": "venir", "vindra": "venir", "vine": "venir",
            "pren": "prendre", "prens": "prendre", "tens": "tenir", "et": "tu", "em": "jo", "meu": "jo", "teu": "tu",
            "nosaltres": "nosaltres"}


def _candidates(word: str) -> list[str]:
    """Matching keys for a gloss, from the most to the least literal."""
    key = _plain(word)
    keys = [key]
    if key in _ALIASES:
        keys.append(_ALIASES[key])
    for suffix in ("se", "s"):  # reflexive verbs: AIXECAR-SE / AIXECAR
        if key.endswith(suffix) and len(key) > 5:
            keys.append(key[: -len(suffix)])
    if key.endswith("es") and len(key) > 4:  # plurals
        keys += [key[:-2], key[:-1], key[:-2] + "a"]
    elif key.endswith("s") and len(key) > 3:
        keys.append(key[:-1])
    if key.endswith("a") and len(key) > 4:  # feminine -> masculine (not FARÀ -> FAR)
        keys += [key[:-1], key[:-1] + "e", key[:-1] + "o"]
    return list(dict.fromkeys(keys))


# Catalan function words: LSC leaves them out, so without a sign they are dropped, not spelled.
FUNCTION_WORDS = {"a", "al", "als", "amb", "de", "del", "dels", "el", "la", "els", "les", "l", "un", "una", "uns", "unes",
                  "i", "o", "que", "per", "pel", "pels", "en", "es", "se", "hi", "ho", "li", "aquest", "aquesta",
                  "aquests", "aquestes", "aquell", "aquella", "ja", "doncs", "com", "fins"}


WH_WORDS = {"que", "qui", "on", "quan", "com", "quant", "quanta", "quants", "quantes", "quin", "quina", "quins", "quines"}
NEGATIONS = {"no", "mai", "ningu", "tampoc"}  # not "cap" (also "head") nor "res"


def sentence_kind(text: str) -> str:
    """statement | yesno | wh | negation | exclamation, from the Catalan sentence (Whisper punctuates).

    The 3D avatar uses it for the face: eyebrows up for yes/no questions, down for wh-questions.
    """
    words = [_plain(w) for w in WORD.findall(text)]
    stripped = text.strip()
    if "?" in stripped:
        return "wh" if any(w in WH_WORDS for w in words) or "perque" in "".join(words[:2]) else "yesno"
    if stripped.endswith("!") or stripped.startswith("¡"):
        return "exclamation"
    if any(w in NEGATIONS for w in words):
        return "negation"
    return "statement"


def _clean_sentence(text: str) -> str:
    line = text.strip().splitlines()[0].strip() if text.strip() else ""
    line = line.strip('"«»“”').strip()
    if line and line[-1] not in ".?!…":
        line += "."
    return line


def _parse_json_object(text: str) -> dict:
    match = re.search(r"\{.*\}", text, flags=re.S)
    if not match:
        raise ValueError("no JSON object")
    return json.loads(match.group(0))


def _with_context(system: str, context: str | None) -> str:
    return f"{system}\n\nContext de la conversa: {context.strip()}." if context and context.strip() else system


CORE_SIGNS = ["JO", "TU", "ELL", "ELLA", "NOSALTRES", "VOSALTRES", "ELLS", "SÍ", "NO", "QUÈ", "ON", "QUAN", "QUI",
              "COM", "QUANT", "AHIR", "AVUI", "DEMÀ", "ARA"]
MAX_CANDIDATES = 150


def candidate_signs(text: str, names: dict[str, str]) -> list[str]:
    """Dictionary signs that may serve for this sentence: same word, same stem, or a multiword sign with the word.

    The model gets them in the prompt so it writes glosses the avatar can find, without
    putting the whole dictionary (thousands of signs) in every call.
    """
    words = [_plain(w) for w in WORD.findall(text)]
    found: dict[str, None] = {}
    for word in words:
        if len(word) < 2:
            continue
        stem = word[:5] if len(word) >= 7 else word[:4] if len(word) >= 5 else None
        for key, label in names.items():
            if key == word or (stem and key.startswith(stem)) or (" " in label and len(word) >= 3 and word in label_words(label)):
                found[label] = None
    return list(found)[:MAX_CANDIDATES]


def label_words(label: str) -> set[str]:
    return {_plain(part) for part in label.split()}


def router(client: AinaClient | None = None, clips_dir: Path | None = None, lexicon_file: Path | None = None) -> APIRouter:
    if client is None:
        load_env()
        client = AinaClient()
    if clips_dir is None:
        clips_dir = Path(os.environ.get("PONT_ASSETS_DIR", REPO_ROOT / "assets")) / "clips"
    lexicon_file = lexicon_file or Path(os.environ.get("PONT_LEXICON_FILE", lexicon.LEXICON_FILE))

    api = APIRouter(prefix="/api", tags=["language"])
    vocabulary = _vocabulary()
    labels = {entry["id"]: entry["label"] for entry in vocabulary.values()}
    # Signs the avatar is meant to have (vocab.json sets for the avatar). Recognition-only glosses are not.
    avatar_vocabulary = {_plain(g["label"]): {"id": g["id"], "label": g["label"]}
                         for s in _vocab_sets() if s.get("purpose") == "avatar" for g in s["glosses"]}
    gloss2cat_system = (PROMPTS / "gloss2cat.md").read_text(encoding="utf-8").strip()
    cat2gloss_system = (PROMPTS / "cat2gloss.md").read_text(encoding="utf-8").strip()
    synonyms_system = (PROMPTS / "synonyms.md").read_text(encoding="utf-8").strip()
    examples = json.loads((PROMPTS / "examples.json").read_text(encoding="utf-8"))
    demo = json.loads((PROMPTS / "demo.json").read_text(encoding="utf-8"))
    signs: dict[str, dict] = lexicon.load(lexicon_file)
    # Demo answers by gloss, whether the recognizer sends ids (ALLERGIA) or labels (AL·LÈRGIA).
    demo_sentences = {" ".join(_plain(w).upper() for w in key.split()): text for key, text in demo["gloss2cat"].items()}

    # The dictionary is built from the network the first time, without delaying the start.
    if not signs and client.available and os.environ.get("PONT_BUILD_LEXICON", "1") == "1":
        def build_in_background() -> None:
            try:
                built = lexicon.build()
                lexicon.save(built, lexicon_file)
                signs.update(built["signs"])
            except Exception:  # noqa: BLE001 - no dictionary is a degraded mode, not an error
                pass
        threading.Thread(target=build_in_background, daemon=True).start()

    def resolve(word: str, clips: dict[str, dict]) -> dict:
        """One gloss -> a token the avatar can play. Prefers lane B's clips, then the dictionary."""
        for key in _candidates(word):
            if key in clips:
                return {**clips[key], "fingerspell": False}
            if key in avatar_vocabulary:
                return {**avatar_vocabulary[key], "fingerspell": False}
            if key in signs:
                return {"id": key.upper(), "label": signs[key]["label"], "fingerspell": False}
        # Small spelling slips (ALERGIA for AL·LÈRGIA) still find their sign.
        key = _plain(word)
        if len(key) >= 5:
            pool = list(clips) + list(avatar_vocabulary) + list(signs)
            close = difflib.get_close_matches(key, pool, n=1, cutoff=0.85)
            if close and close[0] != key:
                return resolve(close[0], clips)
        label = word.strip().upper()
        return {"id": _plain(label).upper() or label, "label": label, "fingerspell": True}

    # --- glosses -> Catalan ---------------------------------------------------------
    def gloss_messages(glosses: list[str], context: str | None) -> list[dict]:
        messages = [{"role": "system", "content": _with_context(gloss2cat_system, context)}]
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
                text = _clean_sentence(client.chat(CHAT_MODEL, gloss_messages(glosses, request.context), max_tokens=200))
                if text and len(text) <= 60 + 40 * len(glosses):
                    return {"text": text, "engine": CHAT_MODEL}
            except AinaError:
                pass
        canned = demo_sentences.get(" ".join(_plain(labels.get(g, g)).upper() for g in glosses))
        if canned:
            return {"text": canned, "engine": "demo"}
        return {"text": word_by_word(glosses), "engine": "fallback"}

    # --- Catalan -> glosses -----------------------------------------------------------
    def merge_multiword(glosses: list[str], clips: dict[str, dict]) -> list[str]:
        """BON + DIA -> BON DIA when the dictionary has the sign as one entry."""
        known = lambda key: key in signs or key in clips or key in avatar_vocabulary  # noqa: E731
        merged, i = [], 0
        while i < len(glosses):
            for size in (3, 2):
                group = glosses[i:i + size]
                if len(group) == size and known(_plain("".join(group))):
                    merged.append(" ".join(group))
                    i += size
                    break
            else:
                merged.append(glosses[i])
                i += 1
        return merged

    def to_tokens(raw: dict, clips: dict[str, dict]) -> tuple[list[dict], list[str]]:
        tokens, unknown = [], []
        for item in merge_multiword([str(g) for g in raw.get("glosses", [])], clips):
            word = str(item).strip()
            if not word:
                continue
            # The model often puts ordinary words (CAFÈ, TARGETA) in "spell": the dictionary decides.
            token = resolve(word, clips)
            if token["fingerspell"] and _plain(word) in FUNCTION_WORDS:
                continue
            tokens.append(token)
            if token["fingerspell"]:
                unknown.append(token["label"])
        return tokens, unknown

    def with_synonyms(text: str, tokens: list[dict], names_to_spell: set[str], names: dict[str, str],
                      clips: dict[str, dict]) -> tuple[list[dict], list[str]]:
        """Before spelling a word, ask ALIA for synonyms or a short paraphrase that the dictionary has.

        Proper names and brands (the model's "spell" list) are spelled as they are. One extra call,
        only when some gloss has no sign; if it fails, the glosses stay as they were.
        """
        missing = [t["label"] for t in tokens if t["fingerspell"] and _plain(t["label"]) not in names_to_spell]
        if not missing:
            return tokens, [t["label"] for t in tokens if t["fingerspell"]]
        nearby = candidate_signs(" ".join(missing), names)
        user = (f"Frase: {text}\nGloses sense signe: {', '.join(missing)}\n"
                f"Signes del diccionari propers: {' | '.join(nearby) or '(cap)'}")
        try:
            reply = _parse_json_object(client.chat(CHAT_MODEL, [
                {"role": "system", "content": synonyms_system}, {"role": "user", "content": user}], max_tokens=300))
        except (AinaError, ValueError):
            return tokens, [t["label"] for t in tokens if t["fingerspell"]]
        alternatives = {_plain(str(k)): v for k, v in reply.items() if isinstance(v, list)}
        out: list[dict] = []
        for token in tokens:
            replaced = None
            if token["fingerspell"] and _plain(token["label"]) not in names_to_spell:
                for option in alternatives.get(_plain(token["label"]), [])[:4]:
                    words = merge_multiword(str(option).split(), clips)
                    candidates = [resolve(w, clips) for w in words]
                    if candidates and len(candidates) <= 3 and not any(c["fingerspell"] for c in candidates):
                        replaced = [{**c, "for": token["label"]} for c in candidates]
                        break
            out += replaced or [token]
        return out, [t["label"] for t in out if t["fingerspell"]]

    coverage = {"sentences": 0, "glosses": 0, "spelled": 0, "bySynonym": 0}

    @api.post("/cat2gloss")
    def catalan_to_gloss(request: TextIn) -> dict:
        text = request.text.strip()

        def answer(body: dict) -> dict:
            body["sentence"] = sentence_kind(text)
            coverage["sentences"] += 1
            coverage["glosses"] += len(body["glosses"])
            coverage["spelled"] += sum(1 for g in body["glosses"] if g.get("fingerspell"))
            coverage["bySynonym"] += sum(1 for g in body["glosses"] if g.get("for"))
            return body

        clips = _clips(clips_dir)
        if client.available:
            names = {key: record["label"] for key, record in signs.items()}
            names.update({key: entry["label"] for key, entry in avatar_vocabulary.items()})
            names.update({key: clip["label"] for key, clip in clips.items()})
            options = list(dict.fromkeys(CORE_SIGNS + candidate_signs(text, names)))
            system = _with_context(cat2gloss_system, request.context) + (
                "\n\nSignes del diccionari que poden servir per a aquesta frase (fes-los servir tal com estan escrits "
                "quan encaixin; si en falta algun, escriu-lo en la forma de diccionari): " + " | ".join(options))
            messages = [{"role": "system", "content": system}]
            for source, target in examples["cat2gloss"]:
                messages += [{"role": "user", "content": source},
                             {"role": "assistant", "content": json.dumps(target, ensure_ascii=False)}]
            messages.append({"role": "user", "content": text})
            try:
                raw = _parse_json_object(client.chat(CHAT_MODEL, messages, max_tokens=300))
                tokens, unknown = to_tokens(raw, clips)
                if tokens:
                    names_to_spell = {_plain(str(w)) for w in raw.get("spell", [])}
                    tokens, unknown = with_synonyms(text, tokens, names_to_spell, names, clips)
                    return answer({"glosses": tokens, "unknown": unknown, "engine": CHAT_MODEL})
            except (AinaError, ValueError):
                pass
        canned = demo["cat2gloss"].get(_plain(text))
        if canned:
            tokens = [resolve(g, clips) for g in canned]
            return answer({"glosses": tokens, "unknown": [t["label"] for t in tokens if t["fingerspell"]], "engine": "demo"})
        # Word by word: keep the words that have a sign, in the sentence's order.
        tokens, unknown = [], []
        for word in WORD.findall(text):
            token = resolve(word, clips)
            if token["fingerspell"]:
                unknown.append(word)
            else:
                tokens.append(token)
        return answer({"glosses": tokens, "unknown": unknown, "engine": "fallback"})

    # --- Speech ----------------------------------------------------------------------
    @api.post("/stt")
    async def speech_to_text(request: Request) -> dict:
        audio = await request.body()
        if not audio:
            raise HTTPException(status_code=422, detail="empty audio")
        if not client.available:
            raise HTTPException(status_code=503, detail="speech recognition needs the AINA API (offline)")
        content_type = request.headers.get("content-type", "audio/wav").split(";")[0]
        extension = {"audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "audio/mpeg": "mp3",
                     "audio/mp4": "m4a", "audio/webm": "webm"}.get(content_type, "wav")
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
        share = round(coverage["spelled"] / coverage["glosses"], 3) if coverage["glosses"] else None
        return {"online": client.available, "chatModel": CHAT_MODEL, "voice": client.voice,
                "coverage": {**coverage, "spelledShare": share},
                "dictionary": len(signs), "clips": len({c["id"] for c in _clips(clips_dir).values()}), "last": client.last}

    return api
