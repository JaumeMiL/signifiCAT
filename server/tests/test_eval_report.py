"""Lane A, written by lane C: the evaluation report for the presentation, with 12 and with 250 signs."""

import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np

ML = Path(__file__).resolve().parents[2] / "ml"
sys.path.insert(0, str(ML))

import eval_report  # noqa: E402


def fake_report(n: int, full_matrix: bool, seed: int = 0) -> dict:
    rng = np.random.default_rng(seed)
    labels = [f"SIGNE{i:03d}" for i in range(n)] + ["_REBUIG"]
    k = len(labels)
    m = np.diag(rng.integers(5, 20, k))
    for _ in range(k * 3):
        m[rng.integers(k), rng.integers(k)] += rng.integers(1, 4)
    per = {g: round(float(m[i, i] / m[i].sum()), 3) for i, g in enumerate(labels)}
    off = [(int(m[i, j]), labels[i], labels[j]) for i in range(k) for j in range(k) if i != j and m[i, j]]
    off.sort(reverse=True)
    summary = {
        "accuracy": round(float(np.trace(m) / m.sum()), 3), "perGloss": per,
        "confusions": [{"gloss": g, "as": a, "count": c} for c, g, a in off[:10]],
        "threshold": 0.6, "acceptedShare": 0.8, "acceptedPrecision": 0.95, "n": int(m.sum()),
    }
    if full_matrix:
        summary["matrix"] = {"labels": labels, "counts": m.tolist()}
    return {"dataset": {}, "evaluation": {"signer": summary, "session": dict(summary, accuracy=0.9)}}


def run(tmp_path: Path, report: dict) -> tuple[str, Path]:
    path = tmp_path / "report.json"
    path.write_text(json.dumps(report), encoding="utf-8")
    out, figure = tmp_path / "docs" / "AVALUACIO.md", tmp_path / "docs" / "figures" / "confusio.svg"
    assert eval_report.main(["--report", str(path), "--out", str(out), "--figure", str(figure)]) == 0
    return out.read_text(encoding="utf-8"), figure


def test_250_signs_with_full_matrix(tmp_path: Path) -> None:
    text, figure = run(tmp_path, fake_report(250, True))
    assert "Deixant fora una persona" in text and "Els 20 més febles" in text and "<details>" in text
    assert "![Matriu de confusió" in text and "figures/confusio.svg" in text
    root = ET.fromstring(figure.read_text(encoding="utf-8"))  # valid XML
    names = {t.text for t in root.iter("{http://www.w3.org/2000/svg}text")}
    assert sum(1 for x in names if x and (x.startswith("SIGNE") or x == "_REBUIG")) == 30


def test_12_signs_from_the_confusion_list_only(tmp_path: Path) -> None:
    text, figure = run(tmp_path, fake_report(12, False))
    assert "Els 20 més febles" not in text  # short table, no folding
    assert "cal que `ml/train.py` hi desi `matrix`" in text
    ET.fromstring(figure.read_text(encoding="utf-8"))


def test_no_evaluation_yet(tmp_path: Path) -> None:
    text, figure = run(tmp_path, {"dataset": {}, "evaluation": {}})
    assert "Encara no hi ha avaluació" in text and not figure.exists()
