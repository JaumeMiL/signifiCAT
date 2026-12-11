"""Recorded takes -> training set, and a report that says which takes are worth keeping. Lane A.

Reads data/takes/<set>/<gloss>/<signer>/<session>/<id>.json, the layout of server/app/storage.py.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from features import extract, quality

RECOGNITION_SETS = ("rec-n1", "rec-n2", "rec-reject")

# Limits of a usable take. Out of range means: look at it in the Review page.
MIN_HANDS_SEEN = 0.5
MIN_ACTIVE_SECONDS = 0.3
MAX_ACTIVE_SECONDS = 3.2
OUTLIER_MAD = 8.0


@dataclass
class Take:
    set: str
    gloss: str
    signer: str
    session: str
    id: str
    path: Path
    features: np.ndarray
    quality: dict
    label: str = ""  # the gloss as written, with accents (Corpus LSC takes carry it)

    @property
    def review_url(self) -> str:
        return f"{self.set}/{self.gloss}/{self.signer}/{self.session}/{self.id}"


CORPUS_MARGIN_MS = 100


def load(data_dir: Path, sets: tuple[str, ...] = RECOGNITION_SETS, glosses: set[str] | None = None) -> list[Take]:
    takes: list[Take] = []
    root = data_dir / "takes"
    for path in sorted(root.glob("*/*/*/*/*.json")):
        set_id, gloss, signer, session = path.relative_to(root).parts[:4]
        if set_id not in sets or (glosses is not None and gloss not in glosses):
            continue
        payload = json.loads(path.read_text(encoding="utf-8"))
        frames, video = payload["frames"], payload.get("video")
        whole = False
        if "corpus" in payload:
            # Cut from continuous signing: keep the annotated stretch, no rest to look for.
            c = payload["corpus"]
            lo = payload.get("cueMs", 0) - CORPUS_MARGIN_MS
            hi = payload.get("cueMs", 0) + c["endMs"] - c["startMs"] + CORPUS_MARGIN_MS
            frames = [f for f in frames if lo <= f["t"] <= hi] or frames
            whole = True
        takes.append(
            Take(
                set=set_id, gloss=gloss, signer=signer, session=session, id=path.stem, path=path,
                features=extract(frames, video, whole), quality=quality(frames, video, whole),
                label=payload.get("corpus", {}).get("gloss", ""),
            )
        )
    return takes


def problems(take: Take) -> list[str]:
    q = take.quality
    found = []
    if take.gloss.startswith("_"):
        return found
    if not q["moved"]:
        found.append("no s'hi detecta moviment")
    if max(q["leftSeen"], q["rightSeen"]) < MIN_HANDS_SEEN:
        found.append(f"mans poc visibles ({max(q['leftSeen'], q['rightSeen']):.0%})")
    if q["activeSeconds"] < MIN_ACTIVE_SECONDS:
        found.append(f"massa curt ({q['activeSeconds']} s)")
    if q["activeSeconds"] > MAX_ACTIVE_SECONDS:
        found.append(f"massa llarg ({q['activeSeconds']} s): potser no ha tornat al repòs")
    return found


def outliers(takes: list[Take]) -> dict[str, float]:
    """Takes far from the rest of their own sign: a wrong sign, a missed cue, hands out of frame.

    Returns take id -> robust distance score (how many MADs above the sign's typical distance).
    """
    if len(takes) < 2:
        return {}
    x = np.stack([t.features for t in takes])
    scale = x.std(axis=0)
    scale[scale < 1e-6] = 1.0
    z = (x - x.mean(axis=0)) / scale
    by_gloss: dict[str, list[int]] = defaultdict(list)
    for i, t in enumerate(takes):
        by_gloss[t.gloss].append(i)
    scores: dict[str, float] = {}
    for gloss, idx in by_gloss.items():
        if gloss.startswith("_") or len(idx) < 6:
            continue
        group = z[idx]
        centre = np.median(group, axis=0)
        dist = np.linalg.norm(group - centre, axis=1)
        med = np.median(dist)
        mad = np.median(np.abs(dist - med)) or 1e-6
        for i, d in zip(idx, dist):
            score = (d - med) / (1.4826 * mad)
            if score > OUTLIER_MAD:
                scores[takes[i].id] = round(float(score), 1)
    return scores


def report(takes: list[Take], target: int, looks_like: dict[str, str] | None = None) -> tuple[str, dict]:
    """Markdown and JSON: counts per sign and person, and the takes to look at.

    looks_like: take id -> why a model trained without it reads it as another sign.
    """
    signers = sorted({t.signer for t in takes})
    glosses = sorted({t.gloss for t in takes})
    counts = Counter((t.gloss, t.signer) for t in takes)
    sessions = Counter((t.gloss, t.signer, t.session) for t in takes)
    far = outliers(takes)

    lines = ["## Dataset", ""]
    lines.append(f"{len(takes)} preses · {len(glosses)} signes · {len(signers)} persones · objectiu {target} per signe i persona")
    lines.append("")
    lines.append("| Signe | " + " | ".join(signers) + " | Total |")
    lines.append("|---|" + "---:|" * (len(signers) + 1))
    missing = []
    for g in glosses:
        cells = []
        for s in signers:
            n = counts[(g, s)]
            cells.append(f"{n}" if n >= target else f"**{n}**")
            if n < target:
                missing.append({"gloss": g, "signer": s, "have": n, "need": target - n})
        lines.append(f"| {g} | " + " | ".join(cells) + f" | {sum(counts[(g, s)] for s in signers)} |")
    lines.append("")
    session_sets: dict[tuple[str, str], set[str]] = defaultdict(set)
    for g, s, session in sessions:
        session_sets[(g, s)].add(session)
    one_session = sorted(k for k, v in session_sets.items() if len(v) == 1 and not k[0].startswith("_"))
    if one_session:
        lines.append(
            "Només una tanda (cal una segona amb canvi de llum, cadira o roba): "
            + ", ".join(f"{g}/{s}" for g, s in one_session)
        )
        lines.append("")

    flagged = []
    for t in takes:
        why = problems(t)
        if looks_like and t.id in looks_like:
            why.append(looks_like[t.id])
        if t.id in far:
            why.append(f"molt diferent de la resta de {t.gloss} ({far[t.id]})")
        if why:
            flagged.append({"take": t.review_url, "why": why})
    lines.append(f"### Preses per revisar ({len(flagged)})")
    lines.append("")
    if flagged:
        lines.append("Obre-les a la pàgina Revisar, mira-les i esborra les dolentes.")
        lines.append("")
        for f in flagged[:60]:
            lines.append(f"- `{f['take']}`: {'; '.join(f['why'])}")
        if len(flagged) > 60:
            lines.append(f"- … i {len(flagged) - 60} més a report.json")
    else:
        lines.append("Cap.")
    lines.append("")
    data = {
        "takes": len(takes),
        "signers": signers,
        "glosses": glosses,
        "counts": {f"{g}/{s}": counts[(g, s)] for g in glosses for s in signers},
        "missing": missing,
        "flagged": flagged,
    }
    return "\n".join(lines), data
