"""The trained model, in a form the browser can run. Lane B (recognition).

    uv run --project server python ml/export_model.py

Reads assets/model/ and writes web/public/sign-model/ (web/public/models/ holds MediaPipe's own):

    model.json   classes, labels, threshold, sizes, feature version
    model.bin    mean and scale as float32, then every layer of every network as float16

The public site has no server, so there the page computes the features and the vote itself
(web/src/recognize/features.ts and local.ts). Run this again after every ml/train.py.

--fixture also writes web/src/recognize/fixtures/takes.json: a few takes with the features and the
answer this code gives for them, which the web tests compare with their own.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from features import FEATURE_VERSION, extract  # noqa: E402
from mlp import MLPClassifier  # noqa: E402
from model import load_model  # noqa: E402

REPO = Path(__file__).resolve().parents[1]
FIXTURE_FRAMES = 24


def networks(model) -> list[list[tuple[np.ndarray, np.ndarray]]]:
    """Every network as its layers (weights, bias). Softmax regression is one network of one layer."""
    if isinstance(model, MLPClassifier):
        return [list(zip(weights, bias)) for weights, bias in zip(model.weights, model.bias)]
    return [[(np.asarray(model.weights), np.asarray(model.bias))]]


def halved(model):
    """The model as the browser has it: weights kept to float16."""
    half = lambda a: np.asarray(a).astype(np.float16).astype(np.float32)  # noqa: E731
    nets = networks(model)
    return MLPClassifier(
        classes=model.classes,
        mean=np.asarray(model.mean, dtype=np.float32),
        scale=np.asarray(model.scale, dtype=np.float32),
        weights=tuple(tuple(half(w) for w, _ in net) for net in nets),
        bias=tuple(tuple(half(b) for _, b in net) for net in nets),
        threshold=model.threshold,
        meta=model.meta,
    )


def export(model, out: Path) -> dict:
    nets = networks(model)
    out.mkdir(parents=True, exist_ok=True)
    head = np.concatenate([np.asarray(model.mean), np.asarray(model.scale)]).astype("<f4")
    body = np.concatenate([part.ravel() for net in nets for w, b in net for part in (w, b)]).astype("<f2")
    (out / "model.bin").write_bytes(head.tobytes() + body.tobytes())
    manifest = {
        "featureVersion": FEATURE_VERSION,
        "kind": model.meta.get("kind", "softmax"),
        "classes": model.classes,
        "labels": model.meta.get("labels", {}),
        "threshold": model.threshold,
        "inputs": int(len(model.mean)),
        "networks": len(nets),
        # Rows and columns of each layer's weights; its bias has as many values as columns.
        "layers": [[int(w.shape[0]), int(w.shape[1])] for w, _ in nets[0]],
        "takes": model.meta.get("takes"),
        "accuracyLeaveSignerOut": model.meta.get("accuracyLeaveSignerOut"),
        "savedAt": model.meta.get("savedAt"),
        "bytes": len(head.tobytes()) + len(body.tobytes()),
    }
    (out / "model.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    return manifest


def _thin(frames: list[dict]) -> list[dict]:
    """A few frames of a take, rounded as the browser sends them."""
    step = max(1, len(frames) // FIXTURE_FRAMES)
    rounded = lambda v: None if v is None else np.round(np.asarray(v, dtype=float), 4).tolist()  # noqa: E731
    keys = ("pose", "poseWorld", "left", "leftWorld", "right", "rightWorld")
    return [{"t": round(float(f["t"]), 1), **{k: rounded(f.get(k)) for k in keys}} for f in frames[::step]]


def fixture(model, takes_dir: Path, out: Path) -> int:
    import synth

    browser = halved(model)
    cases = []

    def add(name: str, frames: list[dict], video: dict | None) -> None:
        answer = browser.classify(frames, video)
        cases.append({
            "name": name, "video": video, "frames": frames,
            "features": np.round(extract(frames, video).astype(float), 5).tolist(),
            "answer": answer,
        })

    made = synth.make_take("PANXA", "rec-n1", "ada", "t1", np.random.default_rng(7))
    add("simulated signer, both hands with world points", _thin(made["frames"]), made["video"])

    real = sorted(takes_dir.glob("corpus/*/*/*/*.json"))[:: max(1, len(list(takes_dir.glob("corpus/*/*/*/*.json"))) // 3)][:3]
    for n, path in enumerate(real):
        payload = json.loads(path.read_text(encoding="utf-8"))
        frames, video = _thin(payload["frames"]), payload.get("video")
        if n == 0:
            add("Corpus LSC take as filmed", frames, video)
        elif n == 1:
            for frame in frames:
                frame["leftWorld"] = frame["rightWorld"] = None
            add("no world points: hand shape from the picture, wide video", frames, {"width": 1280, "height": 720})
        else:
            for frame in frames[:3]:
                frame["left"] = frame["leftWorld"] = frame["right"] = frame["rightWorld"] = None
            frames[len(frames) // 2]["pose"] = None
            for frame in frames[-4:]:
                frame["right"] = frame["rightWorld"] = None
            add("hands and body lost for some frames, no video size", frames, None)
    add("a single frame", _thin(made["frames"])[10:11], made["video"])
    add("nothing seen at all", [{"t": i * 40.0, "pose": None, "poseWorld": None, "left": None, "leftWorld": None,
                                 "right": None, "rightWorld": None} for i in range(5)], None)

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"featureVersion": FEATURE_VERSION, "cases": cases}, ensure_ascii=False), encoding="utf-8")
    return len(cases)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", type=Path, default=REPO / "assets" / "model")
    parser.add_argument("--out", type=Path, default=REPO / "web" / "public" / "sign-model")
    parser.add_argument("--fixture", type=Path, default=None, metavar="TAKES",
                        help="folder with takes/ (corpus set): also write the web test fixture from a few of them")
    args = parser.parse_args(argv)

    model = load_model(args.model)
    if model is None:
        print(f"No model in {args.model}: run ml/train.py first.")
        return 1
    manifest = export(model, args.out)
    print(f"{manifest['networks']} xarxes, {len(manifest['classes'])} signes, {manifest['bytes'] / 1e6:.1f} MB -> {args.out}")
    if args.fixture:
        count = fixture(model, args.fixture, REPO / "web" / "src" / "recognize" / "fixtures" / "takes.json")
        print(f"{count} casos de prova -> web/src/recognize/fixtures/takes.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
