"""Builds avatar clips from the sign videos of one source.

    uv run --project server python -I ml/build_clips.py commons
    uv run --project server python -I ml/build_clips.py wikisign --only A B C

Reads data/<source>/manifest.json (written by <source>_fetch.py) and writes one
clip per sign. Sources whose licence allows redistribution go to assets/clips,
which is in git; the others stay in data/clips, which is not.
Videos already processed are skipped unless --force is given.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from multiprocessing import Pool
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from clips import UnusableClip, build_clip  # noqa: E402
from clips_index import LOCAL_ONLY, clips_root, rebuild_index  # noqa: E402

REPO = Path(__file__).resolve().parents[1]


def _quiet() -> None:
    """The tracking models print a line per frame on stderr; drop it in the workers."""
    devnull = os.open(os.devnull, os.O_WRONLY)
    os.dup2(devnull, 2)


def _build(job: tuple[str, dict]) -> tuple[str, str | None, str]:
    source, entry = job
    from landmarks import extract  # imported here so that each worker loads the models once

    target = clips_root(source) / source / f"{entry['id']}.json"
    try:
        clip = build_clip(extract(REPO / "data" / source / entry["file"]))
    except (UnusableClip, ValueError) as error:
        return entry["label"], None, str(error)
    clip.update(
        id=entry["id"],
        label=entry["label"],
        source=source,
        licence=entry["licence"],
        attribution=entry["attribution"],
        sourceUrl=entry["sourceUrl"],
    )
    target.write_text(json.dumps(clip, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    quality = clip["quality"]
    return entry["label"], f"{clip['count']} frames, {clip['hands']}, seen {quality['right']}/{quality['left']}", ""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("source", help="folder under data/ with a manifest.json and its videos")
    parser.add_argument("--only", nargs="*", help="process only these sign ids")
    parser.add_argument("--force", action="store_true", help="rebuild clips that already exist")
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 4) - 2))
    args = parser.parse_args()

    manifest = json.loads((REPO / "data" / args.source / "manifest.json").read_text(encoding="utf-8"))
    target_dir = clips_root(args.source) / args.source
    target_dir.mkdir(parents=True, exist_ok=True)
    jobs = []
    for entry in manifest:
        if args.only and entry["id"] not in args.only:
            continue
        if not (REPO / "data" / args.source / entry["file"]).is_file():
            continue
        if (target_dir / f"{entry['id']}.json").exists() and not args.force:
            continue
        jobs.append((args.source, entry))
    where = "data/clips (local only)" if args.source in LOCAL_ONLY else "assets/clips"
    print(f"{len(jobs)} videos to process into {where}", flush=True)

    built, rejected = 0, []
    with Pool(args.workers, initializer=_quiet) as pool:
        for number, (label, summary, error) in enumerate(pool.imap_unordered(_build, jobs), start=1):
            if summary is None:
                rejected.append(f"{label} ({error})")
            else:
                built += 1
            if number % 25 == 0 or number == len(jobs):
                print(f"[{number}/{len(jobs)}] {label}: {summary or 'rejected'}", flush=True)

    index = rebuild_index()
    print(f"built {built}, rejected {len(rejected)}; the index has {len(index['clips'])} clips and {len(index['letters'])} letters")
    for line in rejected:
        print("  rejected: " + line)


if __name__ == "__main__":
    main()
