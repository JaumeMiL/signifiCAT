"""Downloads the "Vocabulari bàsic en LSC" sign videos from Wikimedia Commons.

About 1,075 signs at 640x360, published by the Secretaria de Política Lingüística
of the Generalitat de Catalunya. Each file carries its own licence (CC BY 3.0 for
the ones checked), which is copied into the manifest so that the clips can credit it.

    python ml/commons_fetch.py            # download everything
    python ml/commons_fetch.py --list     # only show what is available

Output: data/commons/videos/<ID>.webm and data/commons/manifest.json.
Safe to interrupt and run again: files already present are kept.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import http.client
import json
import re
import time
import urllib.parse
from pathlib import Path

from clips_index import keys_for
from wikisign_fetch import USER_AGENT, sign_id

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "data" / "commons"
CATEGORY = "Category:Videos by Vocabulari bàsic en LSC"
TITLE = re.compile(r"^File:LSC - (.+)\.webm$")
TAGS = re.compile(r"<[^>]+>")
UNKNOWN_LICENCE = "see source page"

# Fetched first: the signs of the emergency-room scenario.
PRIORITY = re.compile(
    r"^(hola|sí|no( \(\d\))?|dolor.*|mal de .*|panxa|estómac|cap|pit|ahir|avui|al·lèrgia|esquena|coll|febre|mareig|"
    r"gràcies|tu|esperar|aquí|metge.*|venir|què|on|quan.*|seure|tranquil.*|infermer.*|hospital|urgènci.*|"
    r"emergència.*|vòmit|medic.*|pastilla|prendre|ara|molt.*|poc|passar|bé|malalt.*|ambulància|sang|respirar)$",
    re.I,
)


class RateLimited(RuntimeError):
    """The server asked us to wait. `seconds` is how long."""

    def __init__(self, seconds: int) -> None:
        super().__init__(f"asked to wait {seconds} s")
        self.seconds = seconds


class Host:
    """One connection to one host, kept open and reused.

    Opening a connection to Wikimedia takes seconds and is sometimes refused, so
    a new one per file would make a thousand downloads take hours.
    """

    def __init__(self, name: str, timeout: int = 40) -> None:
        self.name, self.timeout = name, timeout
        self.connection: http.client.HTTPSConnection | None = None

    def get(self, path: str, attempts: int = 5) -> bytes:
        delay = 3.0
        for attempt in range(1, attempts + 1):
            try:
                if self.connection is None:
                    self.connection = http.client.HTTPSConnection(self.name, timeout=self.timeout)
                self.connection.request("GET", path, headers={"User-Agent": USER_AGENT, "Connection": "keep-alive"})
                response = self.connection.getresponse()
                body = response.read()
                if response.status == 200:
                    return body
                if response.status == 404:
                    raise FileNotFoundError(path)
                if response.status == 429:
                    raise RateLimited(int(response.getheader("Retry-After") or 600))
                wait = delay
            except (OSError, http.client.HTTPException):
                wait = delay
            self.close()
            if attempt == attempts:
                raise RuntimeError(f"gave up on https://{self.name}{path}")
            time.sleep(wait)
            delay *= 2
        raise RuntimeError("unreachable")

    def close(self) -> None:
        if self.connection is not None:
            try:
                self.connection.close()
            finally:
                self.connection = None


API_HOST = Host("commons.wikimedia.org")
FILE_HOST = Host("upload.wikimedia.org")


def _api(params: dict) -> dict:
    return json.loads(API_HOST.get(f"/w/api.php?{urllib.parse.urlencode(params)}"))


def _text(metadata: dict, key: str) -> str:
    value = (metadata.get(key) or {}).get("value") or ""
    return re.sub(r"\s+", " ", html.unescape(TAGS.sub("", str(value)))).strip()


def file_paths(title: str) -> list[str]:
    """Path of a video on upload.wikimedia.org.

    Commons files live under two directory levels taken from the MD5 of their name.
    """
    name = title.removeprefix("File:").replace(" ", "_")
    digest = hashlib.md5(name.encode("utf-8")).hexdigest()
    return [f"/wikipedia/commons/{digest[0]}/{digest[:2]}/{urllib.parse.quote(name)}"]


def available() -> list[dict]:
    """Every sign video of the category. Licences are filled in by add_licences."""
    signs: list[dict] = []
    seen: set[str] = set()
    params = {
        "action": "query",
        "format": "json",
        "list": "categorymembers",
        "cmtitle": CATEGORY,
        "cmtype": "file",
        "cmlimit": "500",
    }
    cursor: dict = {}
    while True:
        body = _api({**params, **cursor})
        for page in (body.get("query") or {}).get("categorymembers", []):
            match = TITLE.match(page.get("title", ""))
            if not match:
                continue
            label = match.group(1).strip()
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
                    "title": page["title"],
                    "file": f"videos/{identifier}.webm",
                    "filePaths": file_paths(page["title"]),
                    "sourceUrl": "https://commons.wikimedia.org/wiki/" + urllib.parse.quote(page["title"].replace(" ", "_"), safe=":/"),
                    "licence": UNKNOWN_LICENCE,
                    "attribution": "Wikimedia Commons contributors",
                }
            )
        if "continue" not in body:
            break
        cursor = body["continue"]
        time.sleep(0.3)
    signs.sort(key=lambda sign: (not PRIORITY.match(sign["label"]), sign["label"].lower()))
    return signs


def _known_words() -> set[str]:
    index = REPO / "assets" / "clips" / "index.json"
    return set(json.loads(index.read_text(encoding="utf-8"))["lookup"]) if index.is_file() else set()


_WORDS: set[str] | None = None


def _has_clip(label: str) -> bool:
    """True when the avatar can already sign this label with a clip from any source."""
    global _WORDS
    if _WORDS is None:
        _WORDS = _known_words()
    return any(key in _WORDS for key, _ in keys_for(label))


def add_licences(signs: list[dict]) -> int:
    """Reads each file's licence and author from its description page. Returns how many are still unknown.

    The API is slow at this, so it goes in small batches and skips what an earlier run already found.
    """
    by_title = {sign["title"]: sign for sign in signs}
    pending = [sign["title"] for sign in signs if sign["licence"] == UNKNOWN_LICENCE and (OUT / sign["file"]).is_file()]
    for start in range(0, len(pending), 20):
        try:
            body = _api(
                {
                    "action": "query",
                    "format": "json",
                    "titles": "|".join(pending[start : start + 20]),
                    "prop": "imageinfo",
                    "iiprop": "extmetadata",
                    "iiextmetadatafilter": "LicenseShortName|Artist",
                }
            )
        except Exception as error:  # noqa: BLE001 - keep what we have and report it
            print(f"licences {start}-{start + 20}: FAILED ({error})", flush=True)
            continue
        for page in (body.get("query") or {}).get("pages", {}).values():
            sign = by_title.get(page.get("title", ""))
            metadata = ((page.get("imageinfo") or [{}])[0]).get("extmetadata") or {}
            if sign and _text(metadata, "LicenseShortName"):
                sign["licence"] = _text(metadata, "LicenseShortName")
                sign["attribution"] = _text(metadata, "Artist") or sign["attribution"]
        time.sleep(0.2)
    return sum(1 for sign in signs if sign["licence"] == UNKNOWN_LICENCE and (OUT / sign["file"]).is_file())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--list", action="store_true", help="show what is available and stop")
    parser.add_argument("--limit", type=int, default=0, help="download at most this many signs")
    parser.add_argument("--pause", type=float, default=2.0, help="seconds to wait between files")
    parser.add_argument("--no-download", action="store_true", help="only write the manifest for the videos already on disk")
    parser.add_argument("--max-waits", type=int, default=6, help="give up after the server asks to wait this many times")
    parser.add_argument("--skip-licences", action="store_true", help="leave the licence lookup for a later run")
    args = parser.parse_args()

    signs = available()
    print(f"{len(signs)} signs", flush=True)
    if args.list:
        print(", ".join(sign["label"] for sign in signs))
        return
    if args.limit:
        signs = signs[: args.limit]

    videos = OUT / "videos"
    videos.mkdir(parents=True, exist_ok=True)
    manifest_path = OUT / "manifest.json"
    if manifest_path.is_file():
        known = {entry["id"]: entry for entry in json.loads(manifest_path.read_text(encoding="utf-8"))}
        for sign in signs:
            previous = known.get(sign["id"])
            if previous and previous.get("licence") not in (None, UNKNOWN_LICENCE):
                sign["licence"], sign["attribution"] = previous["licence"], previous["attribution"]

    def save_manifest() -> int:
        entries = [
            {key: sign[key] for key in ("id", "label", "file", "sourceUrl", "licence", "attribution")}
            for sign in signs
            if (OUT / sign["file"]).is_file() and (OUT / sign["file"]).stat().st_size > 0
        ]
        entries.sort(key=lambda entry: entry["id"])
        manifest_path.write_text(json.dumps(entries, ensure_ascii=False, indent=1), encoding="utf-8")
        return len(entries)

    failed: list[str] = []
    waits = 0
    pending = [] if args.no_download else [sign for sign in signs if not (OUT / sign["file"]).is_file()]
    pending.sort(key=lambda sign: _has_clip(sign["label"]))  # stable: signs no other source has go first
    on_disk = sum(1 for sign in signs if (OUT / sign["file"]).is_file())
    print(f"{on_disk} videos already on disk, {len(pending)} to download", flush=True)
    for number, sign in enumerate(pending, start=1):
        data = None
        for path in sign["filePaths"]:
            while data is None:
                try:
                    data = FILE_HOST.get(path)
                except RateLimited as limit:
                    waits += 1
                    save_manifest()
                    if waits > args.max_waits:
                        break
                    print(f"[{number}/{len(pending)}] asked to wait {limit.seconds} s ({waits}/{args.max_waits})", flush=True)
                    if limit.seconds > 30:  # a short wait is not worth a new connection, which is slow here
                        FILE_HOST.close()
                    time.sleep(limit.seconds + 5)
                except FileNotFoundError:
                    break
                except Exception as error:  # noqa: BLE001 - one bad file must not stop the batch
                    print(f"[{number}/{len(pending)}] {sign['label']}: FAILED ({error})", flush=True)
                    break
            if data is not None or waits > args.max_waits:
                break
        if waits > args.max_waits:
            print("the server keeps asking to wait: stopping here, run again later to continue", flush=True)
            break
        if data is None:
            failed.append(sign["label"])
            continue
        (OUT / sign["file"]).write_bytes(data)
        if number % 20 == 0 or number <= 5:
            print(f"[{number}/{len(pending)}] {sign['label']}: {len(data) // 1024} KB", flush=True)
        if number % 50 == 0:
            save_manifest()
        time.sleep(args.pause)
    FILE_HOST.close()
    print(f"videos: {save_manifest()} of {len(signs)} on disk; failed: {', '.join(failed) or 'none'}", flush=True)

    if not args.skip_licences:
        unknown = add_licences(signs)
        save_manifest()
        licences: dict[str, int] = {}
        for sign in signs:
            licences[sign["licence"]] = licences.get(sign["licence"], 0) + 1
        print(f"licences: {licences}; still unknown: {unknown}", flush=True)
    API_HOST.close()


if __name__ == "__main__":
    main()
