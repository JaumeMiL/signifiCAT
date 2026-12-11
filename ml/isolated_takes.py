"""Dictionary videos (one sign each) -> extra takes for recognition. Lane B, for lane A.

    uv run --project server python -I ml/isolated_takes.py --eaf <folder with the corpus .eaf> [--out data]

For every sign the recogniser knows (corpus glosses with enough examples, and shared/vocab.json)
that also has a video in data/mqdic or data/commons, writes one take per video to
data/takes/isolated/<GLOSS>/<SOURCE>/<source>/<ID>.json, in the format of the recording tool:
the whole video, rest before and after the sign included, as a take recorded with the camera.

They are citation forms by one signer per source: few, but of signs the corpus lacks.
Train with them by adding `isolated` to --sets. Then packs them for the branch corpus-takes.
"""

from __future__ import annotations

import argparse
import json
import os
import tarfile
from multiprocessing import Pool
from pathlib import Path

from clips_index import keys_for, plain

REPO = Path(__file__).resolve().parents[1]
SOURCES = ("commons", "mqdic")
MIN_EXAMPLES = 20
MIN_HAND_SEEN = 0.3


def vocabulary(eaf_dir: Path | None) -> dict[str, str]:
    """Plain word -> gloss id, for every sign the recogniser is trained on."""
    words: dict[str, str] = {}
    vocab = json.loads((REPO / "shared" / "vocab.json").read_text(encoding="utf-8"))
    for group in vocab["sets"]:
        if group.get("purpose") == "recognition":
            for gloss in group["glosses"]:
                words[plain(gloss["label"])] = gloss["id"]
    if eaf_dir is not None:
        from corpus_lsc import all_tokens, gloss_id, gloss_table

        for gloss, examples, _signers in gloss_table(all_tokens(eaf_dir)):
            if examples >= MIN_EXAMPLES:
                words.setdefault(plain(gloss), gloss_id(gloss))
    return words


def jobs(words: dict[str, str]) -> list[tuple[str, dict, str]]:
    found = []
    for source in SOURCES:
        manifest = REPO / "data" / source / "manifest.json"
        if not manifest.is_file():
            continue
        for entry in json.loads(manifest.read_text(encoding="utf-8")):
            # The label itself or its base form: "No (2)" is another NO. Narrower meanings are left out.
            match = next((words[key] for key, rank in keys_for(entry["label"]) if rank <= 3 and key in words), None)
            if match and (REPO / "data" / source / entry["file"]).is_file():
                found.append((source, entry, match))
    return found


def _quiet() -> None:
    devnull = os.open(os.devnull, os.O_WRONLY)
    os.dup2(devnull, 2)


def _take(job: tuple[str, dict, str, str]) -> tuple[str, str, str]:
    source, entry, gloss, out = job
    from landmarks import extract

    try:
        extracted = extract(REPO / "data" / source / entry["file"])
    except Exception as error:  # noqa: BLE001 - one bad video must not stop the batch
        return gloss, entry["id"], f"failed: {error}"
    quality = extracted["quality"]
    if quality["anyHand"] < MIN_HAND_SEEN or quality["frames"] < 8:
        return gloss, entry["id"], f"skipped: a hand is seen in {quality['anyHand']:.0%} of {quality['frames']} frames"
    take = {
        "version": 1, "set": "isolated", "gloss": gloss, "signer": source.upper(), "session": source,
        "source": "camera", "cueMs": 0, "fps": extracted["fps"], "video": extracted["video"], "frames": extracted["frames"],
        "isolated": {"source": source, "id": entry["id"], "label": entry["label"], "sourceUrl": entry.get("sourceUrl"),
                     "licence": entry.get("licence"), "attribution": entry.get("attribution")},
    }
    folder = Path(out) / "takes" / "isolated" / gloss / source.upper() / source
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{entry['id']}.json").write_text(json.dumps(take, separators=(",", ":")), encoding="utf-8")
    return gloss, entry["id"], "ok"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--eaf", type=Path, default=None, help="folder with the corpus .eaf files (data/corpus_lsc/raw)")
    parser.add_argument("--out", type=Path, default=REPO / "data", help="data folder to write takes/isolated into")
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) - 2))
    args = parser.parse_args()

    words = vocabulary(args.eaf)
    todo = jobs(words)
    print(f"{len(set(words.values()))} signs in the recogniser's vocabulary, {len(todo)} dictionary videos match "
          f"{len({gloss for _s, _e, gloss in todo})} of them", flush=True)
    written: dict[str, int] = {}
    with Pool(args.workers, initializer=_quiet) as pool:
        for gloss, sign, result in pool.imap_unordered(_take, [(*job, str(args.out)) for job in todo]):
            if result == "ok":
                written[gloss] = written.get(gloss, 0) + 1
            else:
                print(f"  {gloss} ({sign}): {result}", flush=True)
    root = args.out / "takes"
    archive = args.out / "isolated.tar.xz"
    files = sorted((root / "isolated").glob("*/*/*/*.json"))
    with tarfile.open(archive, "w:xz") as tar:
        for path in files:
            tar.add(path, arcname=str(path.relative_to(root)))
    missing = sorted(set(words.values()) - set(written))
    print(f"{sum(written.values())} takes of {len(written)} signs -> {archive} ({archive.stat().st_size / 1e6:.1f} MB)")
    print(f"signs without a dictionary video ({len(missing)}): {', '.join(missing)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
