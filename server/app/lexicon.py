"""Dictionary of every LSC sign signifiCAT knows by name. Lane C.

Catalan -> glosses is not limited to a fixed list: ALIA-40B writes the glosses freely and
this dictionary maps each one to a sign that exists. Sources, in order of preference:

    assets/clips/index.json        clips lane B has built (the avatar can sign them)
    Vocabulari bàsic en LSC        Wikimedia Commons, ~1,075 signs, CC BY 3.0
    Mira què dic!                  mqdic.edigital.cat, ~3,600 signs (names only; videos stay with lane B)

Build or refresh (needs network; the server also builds it on start if it is missing):

    cd server && uv run python -m app.lexicon

The result, server/lexicon/signs.json, goes to git so every machine has it.
"""

from __future__ import annotations

import json
import re
import sys
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
LEXICON_FILE = SERVER_DIR / "lexicon" / "signs.json"
USER_AGENT = "signifiCAT/0.1 (AINA Hack 2026; LSC-Catalan translator prototype)"

COMMONS_API = "https://commons.wikimedia.org/w/api.php"
COMMONS_CATEGORY = "Category:Videos by Vocabulari bàsic en LSC"
MQDIC_DATA = "https://mqdic.edigital.cat/data/data.json"


def plain(text: str) -> str:
    """Lowercase, no accents, letters and digits only: the matching key."""
    stripped = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "", stripped.lower())


def _get_json(url: str) -> dict:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.loads(response.read())


def commons_entries() -> list[dict]:
    titles: list[str] = []
    params = {"action": "query", "list": "categorymembers", "cmtitle": COMMONS_CATEGORY, "cmlimit": "500",
              "cmtype": "file", "format": "json"}
    while True:
        page = _get_json(COMMONS_API + "?" + urllib.parse.urlencode(params))
        titles += [m["title"] for m in page["query"]["categorymembers"]]
        if "continue" not in page:
            break
        params["cmcontinue"] = page["continue"]["cmcontinue"]
    entries = []
    for title in titles:
        # Most titles are "File:LSC - Name (2).webm"; a few say "LSC -Name", "LSC Name" or "SLC - Name".
        match = re.match(r"^File:(?:LSC|SLC)\s*-?\s*(.+?)(?: \((\d+)\))?\.\w+$", title)
        if not match:
            continue
        name, variant = match.group(1).strip(), match.group(2)
        # "A baix - avall" is one sign with two Catalan names.
        names = [n.strip() for n in name.split(" - ") if n.strip()]
        # A second name in capitals is an acronym ("Ambulatori - CAP"): it must not steal the word "cap".
        names = names[:1] + [n for n in names[1:] if not (n.isupper() and len(n) <= 4)]
        entries.append({"names": names, "source": "commons", "ref": title, "variant": variant})
    return entries


def mqdic_entries() -> list[dict]:
    data = _get_json(MQDIC_DATA)
    families = {f["id"]: f["nom"] for f in data.get("families", [])}
    entries = []
    for word in data["paraules"]:
        name = word["paraula"].strip()
        if not name:
            continue
        topics = [families[f] for f in word.get("families", []) if f in families]
        entries.append({"names": [name], "source": "mqdic", "ref": word["id"], "sense": word.get("repeticio") or None,
                        "topics": topics})
    return entries


def build() -> dict:
    """Merges the sources into {key: {"label", "sources": [...]}}, one entry per Catalan name."""
    signs: dict[str, dict] = {}
    for entry in commons_entries() + mqdic_entries():
        for name in entry["names"]:
            key = plain(name)
            if not key:
                continue
            record = signs.setdefault(key, {"label": name.upper(), "sources": []})
            source = {k: v for k, v in entry.items() if k != "names" and v not in (None, [], "")}
            record["sources"].append(source)
    return {"version": 1, "count": len(signs),
            "sources": {"commons": "Vocabulari bàsic en LSC, Wikimedia Commons, CC BY 3.0 (Secretaria de Política Lingüística)",
                        "mqdic": "Mira què dic!, mqdic.edigital.cat (XTEC). Noms dels signes; llicència dels vídeos per confirmar"},
            "signs": dict(sorted(signs.items()))}


def save(lexicon: dict, path: Path = LEXICON_FILE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(lexicon, ensure_ascii=False, indent=0), encoding="utf-8")


def load(path: Path = LEXICON_FILE) -> dict[str, dict]:
    if not path.is_file():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8")).get("signs", {})
    except ValueError:
        return {}


if __name__ == "__main__":
    lexicon = build()
    save(lexicon)
    counts: dict[str, int] = {}
    for record in lexicon["signs"].values():
        for source in {s["source"] for s in record["sources"]}:
            counts[source] = counts.get(source, 0) + 1
    print(f"{lexicon['count']} noms de signes a {LEXICON_FILE}: {counts}", file=sys.stderr)
