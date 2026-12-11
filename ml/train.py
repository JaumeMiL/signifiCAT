"""Check the recordings, evaluate, train and save the sign classifier. Lane A (recognition).

    uv run --project server python ml/train.py            # data/ -> assets/model/
    uv run --project server python ml/train.py --check    # only the dataset report, no training
    uv run --project server python ml/train.py --data /tmp/pont-synth --out /tmp/pont-model

Writes to --out: model.npz and model.json (what the server loads), report.md and report.json.
The running server picks up a new model on its next request, without restarting.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from dataset import RECOGNITION_SETS, load, report  # noqa: E402
from evaluate import confusion_matrix, cross_validate, markdown, misread, pick_threshold, summarise  # noqa: E402
from model import SignClassifier  # noqa: E402
from mlp import MLPClassifier  # noqa: E402

REPO = Path(__file__).resolve().parents[1]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, default=REPO / "data")
    parser.add_argument("--out", type=Path, default=REPO / "assets" / "model")
    parser.add_argument("--sets", default=",".join(RECOGNITION_SETS), help="sets to train on, comma separated")
    parser.add_argument("--only", default="", help="limit to these glosses, comma separated")
    parser.add_argument("--check", action="store_true", help="dataset report only")
    parser.add_argument("--model", choices=["auto", "softmax", "mlp"], default="auto",
                        help="auto: MLP above 30 signs (the Corpus LSC), softmax regression below")
    parser.add_argument("--train-only", default="isolated",
                        help="sets used for training but never scored (one signer per source)")
    parser.add_argument("--threshold", type=float, default=None, help="override the chosen confidence threshold")
    args = parser.parse_args(argv)

    vocab = json.loads((REPO / "shared" / "vocab.json").read_text(encoding="utf-8"))
    target = int(vocab.get("targetRepsPerSigner", 20))
    sets = tuple(s for s in args.sets.split(",") if s)
    only = {g for g in args.only.split(",") if g} or None

    started = time.time()
    takes = load(args.data, sets, only)
    if not takes:
        print(f"No takes in {args.data / 'takes'} for sets {', '.join(sets)}.")
        return 1
    if len({t.gloss for t in takes}) < 2:
        print(report(takes, target)[0])
        print("Cal com a mínim dos signes per entrenar.")
        return 1

    n_classes = len({t.gloss for t in takes})
    classifier = MLPClassifier if args.model == "mlp" or (args.model == "auto" and n_classes > 30) else SignClassifier
    train_only = {s for s in args.train_only.split(",") if s}
    cv = lambda by: cross_validate(takes, by, classifier=classifier, train_only=train_only)  # noqa: E731
    print(f"{len(takes)} preses, {n_classes} signes, classificador {classifier.__name__}", flush=True)
    by_session = cv("session")
    dataset_md, dataset_json = report(takes, target, misread(cv("random")))
    print(dataset_md)
    if args.check:
        return 0

    sections = [f"# Reconeixement · informe del {time.strftime('%d/%m %H:%M')}", "", dataset_md]
    evaluation = {}
    threshold = args.threshold if args.threshold is not None else pick_threshold(by_session) if by_session else 0.6
    for name, by in (("Deixant fora una tanda", "session"), ("Deixant fora una persona", "signer")):
        results = by_session if by == "session" else cv(by)
        summary = summarise(results, threshold)
        evaluation[by] = summary
        labels, m = confusion_matrix(results) if results else ([], np.zeros((0, 0)))
        section = markdown(name, summary, labels, m)
        sections.append(section)
        print(section)

    model = classifier.fit(np.stack([t.features for t in takes]), [t.gloss for t in takes])
    model.threshold = threshold
    model.meta = {
        "takes": len(takes),
        "signers": sorted({t.signer for t in takes}),
        "sets": list(sets),
        "kind": "mlp" if classifier is MLPClassifier else "softmax",
        "labels": {t.gloss: t.label for t in takes if t.label and t.label != t.gloss},
        "accuracyLeaveSessionOut": evaluation["session"]["accuracy"],
        "accuracyLeaveSignerOut": evaluation["signer"]["accuracy"],
    }
    model.save(args.out)
    (args.out / "report.md").write_text("\n".join(sections), encoding="utf-8")
    (args.out / "report.json").write_text(
        json.dumps({"dataset": dataset_json, "evaluation": evaluation}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    print(f"Model amb {len(model.classes)} classes i llindar {threshold} desat a {args.out} "
          f"({time.time() - started:.1f} s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
