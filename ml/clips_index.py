"""Index of every avatar clip on disk, whatever its origin.

The index is what the avatar and the translation step read to know which signs
exist. Besides the list of clips it holds:

    clips    the signs that can be played: id, label, ref ("source/id"), durationMs.
             Clips whose hand was seen too little are left out and counted in "rejected".
    lookup   word -> clip, for every way a sign can be asked for. Words are
             written without accents, spaces or punctuation, in capitals.
    letters  letter -> clip, for fingerspelling.

When several clips answer to the same word, the best source wins, in the order
of SOURCES; inside a source, an entry named exactly like the word wins over a
variant such as "No (2)" or one half of "Metge - metgessa".
"""

from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
PUBLIC = REPO / "assets" / "clips"
LOCAL = REPO / "data" / "clips"
# Best first. "team" are the signs recorded by the team itself.
SOURCES = ["team", "commons", "mqdic", "wikisign"]
# Sources whose clips must stay out of git. Empty since the team decided (11/12/2026) to commit
# the Mira què dic! clips: its videos carry no licence statement, which every clip file records.
LOCAL_ONLY: set[str] = set()
# A clip is offered only if its main hand was really seen in at least this share of its frames.
MIN_SEEN = 0.5
MIN_SEEN_HIDDEN = 0.35
MIN_SEEN_PAIR = 0.6
# Longer than this is not one sign: a video that repeats it, shows variants or explains something.
MAX_SIGN_MS = 8000

# Dictionary entries that are fingerspelling letters, by the name used in the source.
_LETTER_LABELS = {"LletraNYcast": "Ñ", "L·L": "L·L"}
_LETTER = re.compile(r"^(?:Lletra ?)?([A-ZÇ])\d?$")
_VARIANT = re.compile(r"\s*\(([^)]*)\)")


def clips_root(source: str) -> Path:
    return LOCAL if source in LOCAL_ONLY else PUBLIC


def plain(text: str) -> str:
    """The form words take in the lookup: no accents, no punctuation, capitals."""
    stripped = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return re.sub(r"[^A-Z0-9]+", "", stripped.upper())


def keys_for(label: str) -> list[tuple[str, int]]:
    """Every word a label answers to, with a rank (lower is a closer match)."""
    keys: dict[str, int] = {}

    def add(text: str, rank: int) -> None:
        key = plain(text)
        if key and key not in keys:
            keys[key] = rank

    add(label, 0)
    variants = _VARIANT.findall(label)
    base = _VARIANT.sub("", label).strip()
    # "No (2)" is a second way of signing NO; "Quan (futur)" is a narrower meaning of QUAN.
    numbered = [v for v in variants if v.strip().isdigit()]
    rank = 1 + (int(numbered[0]) if numbered else 1) + (2 if len(variants) > len(numbered) else 0)
    if variants:
        add(base, rank)
    for part in base.split(" - "):
        add(part, rank + 1 if variants else 1)
    return list(keys.items())


def _index(sources: list[str]) -> dict:
    clips: list[dict] = []
    rejected = 0
    lookup: dict[str, tuple[tuple, str]] = {}
    letters: dict[str, tuple[tuple, str]] = {}
    for order, source in enumerate(sources):
        for path in sorted((clips_root(source) / source).glob("*.json")):
            clip = json.loads(path.read_text(encoding="utf-8"))
            reference = f"{source}/{clip['id']}"
            seen = clip["quality"].get("right") or 0
            other = clip["quality"].get("left") or 0
            # In a two-handed sign one hand often hides the other: a well seen hand makes up for it.
            covered = clip["hands"] == "both" and seen >= MIN_SEEN_HIDDEN and (seen + other) / 2 >= MIN_SEEN_PAIR
            usable = (seen >= MIN_SEEN or covered) and clip["durationMs"] <= MAX_SIGN_MS
            # A letter only needs a short stretch in which the handshape was really seen.
            match = _LETTER.match(clip["label"])
            letter = _LETTER_LABELS.get(clip["label"]) or (match.group(1) if match else None)
            if letter and clip.get("steady"):
                score = (order, -seen)
                if letter not in letters or score < letters[letter][0]:
                    letters[letter] = (score, reference)
            if not usable:
                rejected += 1
                continue
            listed = {"id": clip["id"], "label": clip["label"], "ref": reference, "durationMs": clip["durationMs"]}
            if clip.get("world"):
                listed["world"] = True  # it carries the 3D block (see ml/clips.py)
            clips.append(listed)
            for key, rank in keys_for(clip["label"]):
                score = (order, rank, -seen)
                if key not in lookup or score < lookup[key][0]:
                    lookup[key] = (score, reference)

    words = {key: reference for key, (_, reference) in sorted(lookup.items())}
    # Hand-written equivalences, for words whose sign is filed under another name.
    aliases_path = PUBLIC / "aliases.json"
    if aliases_path.is_file():
        for word, target in json.loads(aliases_path.read_text(encoding="utf-8")).items():
            if plain(target) in words:
                words[plain(word)] = words[plain(target)]

    return {"clips": clips, "rejected": rejected, "lookup": words, "letters": {letter: reference for letter, (_, reference) in sorted(letters.items())}}


def _write(folder: Path, index: dict) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def rebuild_index() -> dict:
    """Writes the index that goes to git and, when there are local-only clips, a fuller one next to them.

    The server offers the fuller one when it exists, so a machine that has built
    the local-only sources gets more signs and the others still work.
    """
    public = _index([source for source in SOURCES if source not in LOCAL_ONLY])
    _write(PUBLIC, public)
    if not any((LOCAL / source).is_dir() for source in LOCAL_ONLY):
        return public
    everything = _index(SOURCES)
    _write(LOCAL, everything)
    return everything


if __name__ == "__main__":
    built = rebuild_index()
    print(f"{len(built['clips'])} signs, {built['rejected']} rejected, {len(built['lookup'])} words, {len(built['letters'])} letters")
