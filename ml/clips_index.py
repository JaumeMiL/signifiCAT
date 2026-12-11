"""Index of every avatar clip on disk, whatever its origin."""

from __future__ import annotations

import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CLIPS = REPO / "assets" / "clips"

# Dictionary entries that are fingerspelling letters, by the name used in the source.
_LETTER_LABELS = {"LletraZ": "Z", "LletraNYcast": "Ñ", "L·L": "L·L"}
_SINGLE_LETTER = re.compile(r"^[A-ZÇ]$")


def rebuild_index(clips_dir: Path = CLIPS) -> dict:
    clips, letters = [], {}
    for path in sorted(clips_dir.glob("*/*.json")):
        clip = json.loads(path.read_text(encoding="utf-8"))
        clips.append(
            {
                "id": clip["id"],
                "label": clip["label"],
                "source": clip["source"],
                "durationMs": clip["durationMs"],
                "quality": clip["quality"],
            }
        )
        letter = _LETTER_LABELS.get(clip["label"]) or (clip["label"] if _SINGLE_LETTER.match(clip["label"]) else None)
        if letter and letter not in letters:
            letters[letter] = {"source": clip["source"], "id": clip["id"]}
    index = {"clips": clips, "letters": letters}
    clips_dir.mkdir(parents=True, exist_ok=True)
    (clips_dir / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    return index
