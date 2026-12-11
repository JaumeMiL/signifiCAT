"""Rebuilds the arms of the 3D block of the clips already built, from their own picture tracks.

    python3 ml/ground_clips.py [--clips assets/clips]

For clips whose videos are not at hand: nothing is extracted again. New clips come out of
build_clips.py already like this. Clips done before are left alone.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from clips import ground_clip  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--clips", type=Path, default=ROOT / "assets" / "clips")
    args = parser.parse_args()
    changed = same = 0
    for path in sorted(args.clips.glob("*/*.json")):
        clip = json.loads(path.read_text(encoding="utf-8"))
        if ground_clip(clip):
            path.write_text(json.dumps(clip, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            changed += 1
        else:
            same += 1
    print(f"rebuilt the arms of {changed} clips; {same} left as they were")


if __name__ == "__main__":
    main()
