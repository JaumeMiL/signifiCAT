"""How well the classifier will do on a take it has not seen. Lane A (recognition).

Two tests:
- leave one session out: train without one recording round of one person, test on it
  (new light, chair, clothes: close to the demo);
- leave one signer out: train without one person, test on them (a stranger: the hard case).
"""

from __future__ import annotations

from collections import Counter, defaultdict

import numpy as np

from dataset import Take
from model import REJECT, SignClassifier


MAX_GROUPS = 10


def cross_validate(
    takes: list[Take], by: str, folds: int = 5, classifier=SignClassifier, train_only: set[str] = frozenset()
) -> list[tuple[Take, np.ndarray, list[str]]]:
    """Out-of-fold probabilities for every take.

    by = 'session' or 'signer' to hold out whole groups; 'random' for k random folds, where the
    other takes of the same round stay in training (finds single bad takes, not shifted rounds).
    """
    if by == "random":
        order = np.random.default_rng(0).permutation(len(takes))
        fold_of = {takes[i].id: n % folds for n, i in enumerate(order)}
        group = lambda t: fold_of[t.id]  # noqa: E731
    elif by == "session":
        group = lambda t: (t.signer, t.session)  # noqa: E731
    elif by == "signer":
        group = lambda t: t.signer  # noqa: E731
    else:
        raise ValueError(by)
    groups = sorted({group(t) for t in takes}, key=str)
    if len(groups) > MAX_GROUPS:
        # Many groups (the Corpus LSC has 45 signers and 136 videos): hold them out a fold at a time.
        order = np.random.default_rng(0).permutation(len(groups))
        bucket = {groups[i]: n % folds for n, i in enumerate(order)}
        by_group = group
        group = lambda t: bucket[by_group(t)]  # noqa: E731
        groups = list(range(folds))
    out = []
    for held in groups:
        train = [t for t in takes if group(t) != held]
        test = [t for t in takes if group(t) == held and t.set not in train_only]
        if not train or not test or len({t.gloss for t in train}) < 2:
            continue
        model = classifier.fit(np.stack([t.features for t in train]), [t.gloss for t in train])
        p = model.proba(np.stack([t.features for t in test]))
        out += [(t, row, model.classes) for t, row in zip(test, p)]
    return out


def misread(results, min_confidence: float = 0.9) -> dict[str, str]:
    """Takes that a model trained without them confidently reads as another sign."""
    found = {}
    for take, p, classes in results:
        i = int(p.argmax())
        if classes[i] != take.gloss and p[i] >= min_confidence and not take.gloss.startswith("_"):
            found[take.id] = f"el model hi veu {classes[i]} ({p[i]:.0%}): signe equivocat o mal fet?"
    return found


def summarise(results, threshold: float) -> dict:
    """Accuracy per sign, confusions, and what the confidence threshold does."""
    per = defaultdict(lambda: [0, 0])
    confusion: Counter = Counter()
    accepted = accepted_right = top5 = 0
    for take, p, classes in results:
        guess = classes[int(p.argmax())]
        top5 += take.gloss in [classes[i] for i in np.argsort(-p)[:5]]
        conf = float(p.max())
        right = guess == take.gloss
        per[take.gloss][0] += right
        per[take.gloss][1] += 1
        if not right:
            confusion[(take.gloss, guess)] += 1
        if guess != REJECT and conf >= threshold:
            accepted += 1
            accepted_right += right
    total = sum(n for _, n in per.values())
    return {
        "accuracy": round(sum(r for r, _ in per.values()) / total, 3) if total else None,
        "top5": round(top5 / total, 3) if total else None,
        "perGloss": {g: round(r / n, 3) for g, (r, n) in sorted(per.items())},
        "confusions": [
            {"gloss": g, "as": a, "count": n} for (g, a), n in confusion.most_common(10)
        ],
        "threshold": threshold,
        "acceptedShare": round(accepted / total, 3) if total else None,
        "acceptedPrecision": round(accepted_right / accepted, 3) if accepted else None,
        "n": total,
    }


def pick_threshold(results, max_error: float = 0.05) -> float:
    """Lowest confidence at which at most max_error of the accepted signs are wrong."""
    for threshold in np.arange(0.5, 0.96, 0.05):
        s = summarise(results, float(threshold))
        if s["acceptedPrecision"] is not None and s["acceptedPrecision"] >= 1 - max_error:
            return round(float(threshold), 2)
    return 0.9


def confusion_matrix(results) -> tuple[list[str], np.ndarray]:
    labels = sorted({t.gloss for t, _, _ in results} | {c for _, _, cs in results for c in cs})
    index = {g: i for i, g in enumerate(labels)}
    m = np.zeros((len(labels), len(labels)), dtype=int)
    for take, p, classes in results:
        m[index[take.gloss], index[classes[int(p.argmax())]]] += 1
    return labels, m


def markdown(name: str, s: dict, labels: list[str], m: np.ndarray) -> str:
    lines = [f"### {name}", ""]
    if s["accuracy"] is None:
        return "\n".join(lines + ["No hi ha prou grups per fer aquesta prova.", ""])
    lines.append(
        f"Encert: **{s['accuracy']:.0%}** (entre els 5 primers: {s.get('top5') or 0:.0%}) sobre {s['n']} preses. "
        f"Amb el llindar {s['threshold']}: signifiCAT respon el {s['acceptedShare']:.0%} de les vegades "
        f"i encerta el {s['acceptedPrecision'] or 0:.0%} de les que respon."
    )
    lines.append("")
    lines.append("| Signe | Encert |")
    lines.append("|---|---:|")
    for g, a in s["perGloss"].items():
        lines.append(f"| {g} | {a:.0%} |")
    lines.append("")
    if s["confusions"]:
        lines.append("Confusions més freqüents: " + ", ".join(
            f"{c['gloss']} → {c['as']} ({c['count']})" for c in s["confusions"]
        ))
        lines.append("")
    short = [l[:6] for l in labels]
    lines.append("<details><summary>Matriu de confusió (files: signe real; columnes: predicció)</summary>")
    lines.append("")
    lines.append("```")
    lines.append(" " * 12 + " ".join(f"{s:>6}" for s in short))
    for label, row in zip(labels, m):
        lines.append(f"{label[:12]:<12}" + " ".join(f"{v:>6}" if v else "     ." for v in row))
    lines.append("```")
    lines.append("</details>")
    lines.append("")
    return "\n".join(lines)
