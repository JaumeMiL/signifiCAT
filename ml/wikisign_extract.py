"""Builds avatar clips from the recovered Wikisign LSC videos.

    uv run --project server python ml/wikisign_extract.py [--only ID ...]

Reads data/wikisign/manifest.json, writes assets/clips/wikisign/<ID>.json and
refreshes assets/clips/index.json. Videos already processed are skipped.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from clips import UnusableClip, build_clip  # noqa: E402
from clips_index import rebuild_index  # noqa: E402
from landmarks import extract  # noqa: E402

REPO = Path(__file__).resolve().parents[1]
SOURCE = REPO / "data" / "wikisign"
TARGET = REPO / "assets" / "clips" / "wikisign"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--only", nargs="*", help="process only these sign ids")
    parser.add_argument("--force", action="store_true", help="rebuild clips that already exist")
    args = parser.parse_args()

    manifest = json.loads((SOURCE / "manifest.json").read_text(encoding="utf-8"))
    TARGET.mkdir(parents=True, exist_ok=True)
    built = skipped = 0
    rejected: list[str] = []
    for entry in manifest:
        if args.only and entry["id"] not in args.only:
            continue
        target = TARGET / f"{entry['id']}.json"
        if target.exists() and not args.force:
            skipped += 1
            continue
        try:
            clip = build_clip(extract(SOURCE / entry["file"]))
        except (UnusableClip, ValueError) as error:
            rejected.append(f"{entry['label']} ({error})")
            continue
        clip.update(
            id=entry["id"],
            label=entry["label"],
            source="wikisign",
            licence=entry["licence"],
            attribution=entry["attribution"],
            sourceUrl=entry["sourceUrl"],
        )
        target.write_text(json.dumps(clip, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        built += 1
        print(f"{entry['label']}: {len(clip['frames'])} frames, hands {clip['quality']['left']}/{clip['quality']['right']}", flush=True)

    index = rebuild_index()
    print(f"built {built}, already there {skipped}, rejected {len(rejected)}; index has {len(index['clips'])} clips")
    for line in rejected:
        print("  rejected: " + line)


if __name__ == "__main__":
    main()
