"""A sentence for the "Signes → Català" demo: dictionary videos of single signs, one after another.

    uv run --project server python ml/demo_video.py DONA VOLER DORMIR

We do not sign well enough to film the demo ourselves, so the sentence is built from the
"Vocabulari bàsic en LSC" videos on Wikimedia Commons (data/commons, see ml/commons_fetch.py):
each video is cut to the sign itself with a little rest on each side, and the cuts are joined
with the hands down in between, the way the page expects a person to sign (see
web/src/recognize/segmenter.ts: a short rest closes a sign, a long one closes the sentence).

Output: web/public/sign-model/demo.mp4 and demo.json (the glosses, and the source, licence and
author of every video, which the page must show).
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

from features import active_window, to_sequence
from landmarks import extract

REPO = Path(__file__).resolve().parents[1]
COMMONS = REPO / "data" / "commons"
OUT = REPO / "web" / "public" / "sign-model"

# Rest kept on each side of a sign. Two of them make the pause between signs: long enough to
# close the sign (0.35 s), far shorter than the pause that closes the sentence (2.5 s).
PAD_S = 0.55
# Still frames before the first sign (the page measures the rest pose) and after the last one
# (the page closes the sentence). The video loops, so both add up between two rounds.
LEAD_S = 1.5
TAIL_S = 3.5
# The dictionary videos are 640x360: the hand tracker in the browser needs the hands bigger.
SIZE = (1280, 720)
FPS = 25


def sign_window(video: Path) -> tuple[float, float]:
    """Seconds where the sign starts and ends in its dictionary video, rest left out."""
    got = extract(video)
    seq = to_sequence(got["frames"], got["video"])
    first, last = active_window(seq)
    t = np.asarray(seq.t, dtype=float) / 1000.0
    return float(t[first]), float(t[last])


def build(glosses: list[str], out: Path) -> dict:
    manifest = {entry["id"]: entry for entry in json.loads((COMMONS / "manifest.json").read_text(encoding="utf-8"))}
    missing = [gloss for gloss in glosses if gloss not in manifest]
    if missing:
        raise SystemExit(f"no Commons video for: {', '.join(missing)} (python ml/commons_fetch.py)")
    inputs: list[str] = []
    chains: list[str] = []
    credits = []
    for index, gloss in enumerate(glosses):
        entry = manifest[gloss]
        video = COMMONS / entry["file"]
        start, end = sign_window(video)
        lo, hi = max(0.0, start - PAD_S), end + PAD_S
        print(f"{gloss}: sign from {start:.2f} s to {end:.2f} s, cut {lo:.2f}-{hi:.2f}", flush=True)
        inputs += ["-i", str(video)]
        chains.append(
            f"[{index}:v]trim=start={lo:.3f}:end={hi:.3f},setpts=PTS-STARTPTS,fps={FPS},"
            f"scale={SIZE[0]}:{SIZE[1]}:flags=lanczos,setsar=1[v{index}]"
        )
        credits.append({key: entry.get(key) for key in ("id", "label", "sourceUrl", "licence", "attribution")})
    joined = "".join(f"[v{index}]" for index in range(len(glosses)))
    graph = ";".join(chains) + (
        f";{joined}concat=n={len(glosses)}:v=1:a=0,"
        f"tpad=start_mode=clone:start_duration={LEAD_S}:stop_mode=clone:stop_duration={TAIL_S}[out]"
    )
    out.mkdir(parents=True, exist_ok=True)
    target = out / "demo.mp4"
    made = subprocess.run(
        ["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", graph, "-map", "[out]", "-an",
         "-c:v", "libx264", "-preset", "slow", "-crf", "27", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(target)],
        capture_output=True, text=True, check=False,
    )
    if made.returncode != 0:
        raise SystemExit(f"ffmpeg failed:\n{made.stderr}")
    # "NO_1" is the first of several videos of NO: the sign the page should read is NO.
    signed = [re.sub(r"_\d+$", "", gloss) for gloss in glosses]
    info = {"glosses": signed, "video": "demo.mp4", "bytes": target.stat().st_size, "signs": credits}
    (out / "demo.json").write_text(json.dumps(info, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return info


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("glosses", nargs="+", help="ids of the Commons videos, in the order they are signed")
    parser.add_argument("--out", type=Path, default=OUT)
    args = parser.parse_args()
    info = build([gloss.upper() for gloss in args.glosses], args.out)
    print(f"{' '.join(info['glosses'])} -> {args.out / 'demo.mp4'} ({info['bytes'] / 1e3:.0f} kB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
