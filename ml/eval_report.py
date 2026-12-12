"""Evaluation report for the presentation: docs/AVALUACIO.md and docs/figures/confusio.svg. Lane A (written by lane C).

    uv run --project server python ml/eval_report.py [--report assets/model/report.json]

Reads the report.json that ml/train.py writes (evaluation.session and evaluation.signer, from
ml/evaluate.py::summarise). Works with any number of classes (12 or 250).

The figure shows the 30 most confused signs. With the full matrix in the report
(evaluation.<by>.matrix = {"labels": [...], "counts": [[...]]}, rows = real sign, columns =
prediction) it is exact; without it, it is built from the "confusions" list, which only keeps
the most frequent ones. Only numpy; the SVG is written by hand.
"""

from __future__ import annotations

import argparse
import json
from html import escape
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
REJECT = "_REBUIG"
NAMES = {"signer": "Deixant fora una persona", "session": "Deixant fora una tanda"}


def pct(value: float | None) -> str:
    return "—" if value is None else f"{value:.0%}"


def matrix(summary: dict) -> tuple[list[str], np.ndarray]:
    """Full confusion matrix if the report has it, otherwise one rebuilt from the listed confusions."""
    full = summary.get("matrix")
    if full and full.get("labels"):
        return list(full["labels"]), np.asarray(full["counts"], dtype=int)
    labels = sorted({c["gloss"] for c in summary.get("confusions", [])} | {c["as"] for c in summary.get("confusions", [])})
    index = {g: i for i, g in enumerate(labels)}
    m = np.zeros((len(labels), len(labels)), dtype=int)
    for c in summary.get("confusions", []):
        m[index[c["gloss"]], index[c["as"]]] += int(c["count"])
    return labels, m


def most_confused(labels: list[str], m: np.ndarray, n: int = 30) -> tuple[list[str], np.ndarray]:
    """The n signs with most errors, counting both missed and wrongly predicted, in a readable order."""
    if not labels:
        return [], m
    off = m.copy()
    np.fill_diagonal(off, 0)
    errors = off.sum(axis=0) + off.sum(axis=1)
    keep = [i for i in np.argsort(-errors, kind="stable") if errors[i] > 0][:n]
    if not keep:
        return [], np.zeros((0, 0), dtype=int)
    # Group signs that are confused with each other: greedy chain by strongest confusion.
    order = [keep[0]]
    rest = set(keep[1:])
    while rest:
        last = order[-1]
        nxt = max(rest, key=lambda j: (off[last, j] + off[j, last], errors[j]))
        order.append(nxt)
        rest.remove(nxt)
    return [labels[i] for i in order], m[np.ix_(order, order)]


def svg(labels: list[str], m: np.ndarray, title: str) -> str:
    """Heatmap of row-normalised confusion: each row says where takes of that sign ended up."""
    n = len(labels)
    cell = 22 if n > 15 else 34
    left = top = 12 + 7 * max([len(x) for x in labels] + [4])
    width, height = left + n * cell + 20, top + n * cell + 60
    rows = m.sum(axis=1, keepdims=True)
    share = np.divide(m, rows, out=np.zeros(m.shape), where=rows > 0)
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" '
        'font-family="system-ui, -apple-system, Segoe UI, sans-serif">',
        f'<rect width="{width}" height="{height}" fill="#ffffff"/>',
        f'<text x="{left}" y="{height - 30}" font-size="13" fill="#333">{escape(title)}</text>',
        f'<text x="{left}" y="{height - 12}" font-size="11" fill="#777">Files: signe real · columnes: predicció · '
        'color: part de les preses de la fila · diagonal en blau, errors en taronja</text>',
    ]
    for i, label in enumerate(labels):
        y = top + i * cell + cell / 2 + 4
        out.append(f'<text x="{left - 6}" y="{y:.1f}" font-size="11" text-anchor="end" fill="#222">{escape(label)}</text>')
        x = left + i * cell + cell / 2 + 4
        out.append(f'<text x="{x:.1f}" y="{top - 6}" font-size="11" fill="#222" transform="rotate(-60 {x:.1f} {top - 6})">'
                   f'{escape(label)}</text>')
    for i in range(n):
        for j in range(n):
            x, y, s = left + j * cell, top + i * cell, share[i, j]
            if m[i, j] == 0:
                out.append(f'<rect x="{x}" y="{y}" width="{cell}" height="{cell}" fill="#f6f6f6" stroke="#fff"/>')
                continue
            # Blue for right answers, orange for confusions; lightness from the share.
            hue = "33,102,172" if i == j else "230,97,1"
            out.append(f'<rect x="{x}" y="{y}" width="{cell}" height="{cell}" fill="rgb({hue})" '
                       f'fill-opacity="{0.15 + 0.85 * s:.2f}" stroke="#fff"><title>{escape(labels[i])} → '
                       f'{escape(labels[j])}: {m[i, j]}</title></rect>')
            if cell >= 22:
                color = "#fff" if s > 0.55 else "#222"
                out.append(f'<text x="{x + cell / 2}" y="{y + cell / 2 + 4}" font-size="10" text-anchor="middle" '
                           f'fill="{color}">{m[i, j]}</text>')
    out.append("</svg>")
    return "\n".join(out)


def markdown(report: dict, figure: str | None) -> str:
    evaluation = report.get("evaluation", {})
    lines = ["# Avaluació del reconeixement", "",
             "Generat per `ml/eval_report.py` a partir d'`assets/model/report.json`.", ""]
    rows = []
    for by in ("signer", "session"):
        s = evaluation.get(by)
        if not s or s.get("accuracy") is None:
            continue
        rows.append(f"| {NAMES[by]} | {pct(s['accuracy'])} | {s['n']} | {s['threshold']} | "
                    f"{pct(s['acceptedShare'])} | {pct(s['acceptedPrecision'])} |")
    if rows:
        lines += ["## Resum", "",
                  "| Prova | Encert | Preses | Llindar | signifiCAT respon | Encert quan respon |",
                  "|---|---:|---:|---:|---:|---:|", *rows, ""]
        lines += ["«Deixant fora una persona» és la xifra honesta per a la presentació: el model no ha vist mai "
                  "aquella persona. Per sota del llindar, signifiCAT no tradueix: pregunta «Ho he entès bé?».", ""]
    else:
        lines += ["Encara no hi ha avaluació al report.", ""]

    main = evaluation.get("signer") or evaluation.get("session") or {}
    other = evaluation.get("session") or {}
    per = main.get("perGloss", {})
    if per:
        ranked = sorted(per.items(), key=lambda kv: (kv[1], kv[0]))
        signs = [g for g, _ in ranked if g != REJECT]
        lines += ["## Per signe", "",
                  f"{len(signs)} signes. Mitjana per signe: **{pct(float(np.mean([per[g] for g in signs])) if signs else None)}**. "
                  f"Amb un 80 % o més: {sum(per[g] >= 0.8 for g in signs)}. Per sota del 50 %: {sum(per[g] < 0.5 for g in signs)}.", ""]

        def table(items):
            out = ["| Signe | Deixant fora una persona | Deixant fora una tanda |", "|---|---:|---:|"]
            out += [f"| {g} | {pct(a)} | {pct(other.get('perGloss', {}).get(g))} |" for g, a in items]
            return out

        if len(ranked) > 40:
            lines += ["Els 20 més febles:", "", *table(ranked[:20]), "",
                      "<details><summary>Tots els signes</summary>", "", *table(ranked), "", "</details>", ""]
        else:
            lines += [*table(ranked), ""]
    if main.get("confusions"):
        lines += ["## Confusions", "", "Les més freqüents: " + ", ".join(
            f"{c['gloss']} → {c['as']} ({c['count']})" for c in main["confusions"]) + ".", ""]
    if figure:
        lines += [f"![Matriu de confusió dels signes més confosos]({figure})", ""]
        if not main.get("matrix"):
            lines += ["La figura només inclou les confusions que llista el report. Per a la matriu sencera, "
                      "cal que `ml/train.py` hi desi `matrix` (vegeu la capçalera d'aquest script).", ""]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--report", type=Path, default=REPO / "assets" / "model" / "report.json")
    parser.add_argument("--out", type=Path, default=REPO / "docs" / "AVALUACIO.md")
    parser.add_argument("--figure", type=Path, default=REPO / "docs" / "figures" / "confusio.svg")
    parser.add_argument("--top", type=int, default=30)
    args = parser.parse_args(argv)

    report = json.loads(args.report.read_text(encoding="utf-8"))
    evaluation = report.get("evaluation", {})
    by = "signer" if evaluation.get("signer", {}).get("accuracy") is not None else "session"
    figure = None
    if by in evaluation:
        labels, m = most_confused(*matrix(evaluation[by]), n=args.top)
        if labels:
            args.figure.parent.mkdir(parents=True, exist_ok=True)
            args.figure.write_text(svg(labels, m, f"{NAMES[by]}: els {len(labels)} signes més confosos"), encoding="utf-8")
            figure = Path("figures") / args.figure.name if args.figure.parent == args.out.parent / "figures" else args.figure
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(markdown(report, figure.as_posix() if figure else None), encoding="utf-8")
    print(f"{args.out}" + (f" i {args.figure}" if figure else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
