"""Downloads the sign videos of "Mira què dic!" (mqdic.edigital.cat), about 3,600 signs.

The dictionary does not state a licence for its videos. The videos stay in
data/mqdic, outside git. The clips built from them (hand and body points only)
are committed by decision of the team; each one records "not stated" as its licence.

    python ml/mqdic_fetch.py            # download everything
    python ml/mqdic_fetch.py --list     # only show what is available

Output: data/mqdic/videos/<ID>.mp4 and data/mqdic/manifest.json.
Safe to interrupt and run again: files already present are kept.
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.parse
from pathlib import Path

from commons_fetch import Host, RateLimited
from wikisign_fetch import sign_id

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "data" / "mqdic"
SITE = "mqdic.edigital.cat"
LICENCE = "not stated"
ATTRIBUTION = "Mira què dic! Diccionari multimèdia de signes de Catalunya (mqdic.edigital.cat)"


def available(host: Host) -> list[dict]:
    words = json.loads(host.get("/data/data.json"))["paraules"]
    signs: list[dict] = []
    seen: set[str] = set()
    for word in words:
        videos = word.get("videos") or []
        if not videos or not word.get("paraula"):
            continue
        # Homonyms are told apart by a note such as COS or ADVERBI.
        note = (word.get("repeticio") or "").strip()
        label = f"{word['paraula'].strip()} ({note})" if note else word["paraula"].strip()
        identifier = base = sign_id(label)
        if not base:
            continue
        copy = 2
        while identifier in seen:
            identifier, copy = f"{base}__{copy}", copy + 1
        seen.add(identifier)
        signs.append(
            {
                "id": identifier,
                "label": label,
                "file": f"videos/{identifier}.mp4",
                "path": "/data/videos/" + urllib.parse.quote(videos[0]),
                "sourceUrl": f"https://{SITE}/index.html",
                "licence": LICENCE,
                "attribution": ATTRIBUTION,
            }
        )
    return signs


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--list", action="store_true", help="show what is available and stop")
    parser.add_argument("--limit", type=int, default=0, help="download at most this many signs")
    parser.add_argument("--pause", type=float, default=0.3, help="seconds to wait between files")
    args = parser.parse_args()

    host = Host(SITE)
    signs = available(host)
    print(f"{len(signs)} signs", flush=True)
    if args.list:
        print(", ".join(sign["label"] for sign in signs))
        return
    if args.limit:
        signs = signs[: args.limit]

    (OUT / "videos").mkdir(parents=True, exist_ok=True)

    def save_manifest() -> int:
        entries = [
            {key: sign[key] for key in ("id", "label", "file", "sourceUrl", "licence", "attribution")}
            for sign in signs
            if (OUT / sign["file"]).is_file()
        ]
        (OUT / "manifest.json").write_text(json.dumps(entries, ensure_ascii=False, indent=1), encoding="utf-8")
        return len(entries)

    pending = [sign for sign in signs if not (OUT / sign["file"]).is_file()]
    print(f"{len(signs) - len(pending)} videos already on disk, {len(pending)} to download", flush=True)
    failed: list[str] = []
    for number, sign in enumerate(pending, start=1):
        try:
            data = host.get(sign["path"])
        except RateLimited as limit:
            print(f"asked to wait {limit.seconds} s: stopping here, run again later to continue", flush=True)
            break
        except Exception as error:  # noqa: BLE001 - one bad file must not stop the batch
            failed.append(sign["label"])
            print(f"[{number}/{len(pending)}] {sign['label']}: FAILED ({error})", flush=True)
            continue
        (OUT / sign["file"]).write_bytes(data)
        if number % 100 == 0 or number <= 3:
            print(f"[{number}/{len(pending)}] {sign['label']}: {len(data) // 1024} KB", flush=True)
            save_manifest()
        time.sleep(args.pause)
    host.close()
    print(f"videos: {save_manifest()} of {len(signs)} on disk; failed: {len(failed)}", flush=True)


if __name__ == "__main__":
    main()
