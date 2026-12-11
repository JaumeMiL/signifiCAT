"""Recovers the Wikisign LSC sign videos that the Internet Archive still preserves.

The original site (lsc.wikisign.org) is offline. Its content is CC BY-SA 2.0 ES,
so anything derived from these videos must keep attribution and the same licence.

    python ml/wikisign_fetch.py            # download everything that is archived
    python ml/wikisign_fetch.py --list     # only show what is available

Output: data/wikisign/videos/<ID>.<ext> and data/wikisign/manifest.json.
Safe to interrupt and run again: files already present are kept.
"""

from __future__ import annotations

import argparse
import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "data" / "wikisign"
CDX = "https://web.archive.org/cdx/search/cdx"
LICENCE = "CC BY-SA 2.0 ES"
ATTRIBUTION = "Wikisign LSC (lsc.wikisign.org), via the Internet Archive"
USER_AGENT = "pont-hackathon-prototype/0.1 (research use of archived CC BY-SA content)"

# Fetched first: the fingerspelling alphabet and the few signs of the emergency-room scenario.
PRIORITY = re.compile(r"^([A-ZÇ]|[A-Z]2|LL|RR|SS|L·L|Lletra.*|Alfabet.*|Ahir|Aquí|Ara|Quan|Hospital|Bé|Haver|No .*|Demanar|Dia|Sempre)$")

VIDEO_EXT = re.compile(r"\.(flv|mp4|webm|mov|avi|ogv)$", re.I)
TRANSCODE = re.compile(r"\.(flv|mp4|mov|avi)\.480p(\.vp9)?$", re.I)


def fetch(url: str, timeout: int = 90, attempts: int = 5) -> bytes:
    delay = 5.0
    for attempt in range(1, attempts + 1):
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code == 404:
                raise
            wait = 45.0 if error.code == 429 else delay
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            wait = delay
        if attempt == attempts:
            raise RuntimeError(f"gave up on {url}")
        time.sleep(wait)
        delay *= 2
    raise RuntimeError("unreachable")


def sign_id(name: str) -> str:
    plain = "".join(c for c in unicodedata.normalize("NFD", name) if not unicodedata.combining(c))
    return re.sub(r"[^A-Z0-9]+", "_", plain.upper()).strip("_")


def rank(filename: str) -> int:
    """Lower is better: the uploaded original first, then the site's own transcodes."""
    stem = VIDEO_EXT.sub("", filename)
    if not TRANSCODE.search(stem):
        return 0
    return 2 if stem.lower().endswith(".vp9") else 1


def available() -> list[dict]:
    query = urllib.parse.urlencode(
        {
            "url": "lsc.wikisign.org/upload/",
            "matchType": "prefix",
            "fl": "original,timestamp,mimetype,length",
            "collapse": "urlkey",
            "filter": "statuscode:200",
        }
    )
    rows = fetch(f"{CDX}?{query}", timeout=180).decode("utf-8").splitlines()

    best: dict[str, dict] = {}
    for row in rows:
        parts = row.split()
        if len(parts) != 4 or not parts[2].startswith("video/"):
            continue
        original, timestamp, _mime, length = parts
        filename = urllib.parse.unquote(original.rsplit("/", 1)[1])
        if not VIDEO_EXT.search(filename):
            continue
        name = TRANSCODE.sub("", VIDEO_EXT.sub("", filename))
        candidate = {
            "name": name,
            "filename": filename,
            "original": original,
            "timestamp": timestamp,
            "bytes": int(length),
            "rank": rank(filename),
        }
        current = best.get(name)
        if current is None or candidate["rank"] < current["rank"]:
            best[name] = candidate

    entries, used = [], set()
    for name in sorted(best):
        base = sign_id(name) or "SIGNE"
        identifier, n = base, 2
        while identifier in used:
            identifier, n = f"{base}__{n}", n + 1
        used.add(identifier)
        entries.append({**best[name], "id": identifier, "label": name.replace("_", " ").strip()})
    return entries


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--list", action="store_true", help="show what is archived and exit")
    parser.add_argument("--pause", type=float, default=1.0, help="seconds each worker waits between downloads")
    parser.add_argument("--workers", type=int, default=4, help="simultaneous downloads; keep it low, the archive is a shared service")
    args = parser.parse_args()

    entries = available()
    print(f"{len(entries)} signs with an archived video")
    if args.list:
        print(", ".join(entry["label"] for entry in entries))
        return

    videos = OUT / "videos"
    videos.mkdir(parents=True, exist_ok=True)
    entries.sort(key=lambda entry: (0 if PRIORITY.match(entry["label"].replace(" ", "_")) or PRIORITY.match(entry["label"]) else 1, entry["label"]))
    lock = threading.Lock()
    failed: list[str] = []
    done = 0

    def target_of(entry: dict) -> Path:
        return videos / f"{entry['id']}.{VIDEO_EXT.search(entry['filename']).group(1).lower()}"

    def write_manifest() -> list[dict]:
        manifest = [
            {
                "id": entry["id"],
                "label": entry["label"],
                "file": f"videos/{target_of(entry).name}",
                "sourceUrl": entry["original"],
                "archivedAt": entry["timestamp"],
                "licence": LICENCE,
                "attribution": ATTRIBUTION,
            }
            for entry in sorted(entries, key=lambda e: e["id"])
            if target_of(entry).exists()
        ]
        (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
        return manifest

    def download(entry: dict) -> None:
        nonlocal done
        target = target_of(entry)
        note = "already there"
        if not target.exists():
            url = f"https://web.archive.org/web/{entry['timestamp']}id_/{entry['original']}"
            try:
                data = fetch(url)
                if len(data) < 5_000 or data[:15].lstrip().lower().startswith((b"<!doctype", b"<html")):
                    raise ValueError("not a video")
                partial = target.with_suffix(target.suffix + ".part")
                partial.write_bytes(data)
                partial.replace(target)
                note = f"{len(data) // 1024} KB"
                time.sleep(args.pause)
            except Exception as error:  # noqa: BLE001 - one bad file must not stop the rest
                note = f"FAILED ({error})"
                with lock:
                    failed.append(entry["label"])
        with lock:
            done += 1
            print(f"[{done}/{len(entries)}] {entry['label']}: {note}", flush=True)
            if done % 10 == 0:
                write_manifest()

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        list(pool.map(download, entries))
    manifest = write_manifest()

    print(f"done: {len(manifest)} videos, {len(failed)} failed")
    if failed:
        print("failed: " + ", ".join(failed))


if __name__ == "__main__":
    main()
