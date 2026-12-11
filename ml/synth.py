"""Synthetic takes, to build and test the recognition pipeline before real recordings exist.

    uv run --project server python ml/synth.py --out /tmp/pont-synth [--signers 3] [--reps 20]

Writes the same layout as the recording tool: <out>/takes/<set>/<gloss>/<signer>/<session>/<id>.json.
Each gloss moves the hands to its own place with its own hand shape; each signer has a slightly
different body, reach and speed, so leaving one signer out is a fair test.
Never mix these into data/: they are not signs.
"""

from __future__ import annotations

import argparse
import json
import zlib
from pathlib import Path

import numpy as np

POSE_COUNT, HAND_COUNT = 25, 21
FPS = 30


def _seed(text: str) -> int:
    return zlib.crc32(text.encode())


def _gloss_profile(gloss: str) -> dict:
    r = np.random.default_rng(_seed(gloss))
    return {
        "right": r.uniform([0.30, 0.15], [0.55, 0.70]),
        "left": r.uniform([0.45, 0.15], [0.70, 0.70]) if r.random() < 0.5 else None,
        "curl": r.uniform(0, 1),
        "wobble": r.uniform(0.0, 0.04),
        "freq": r.uniform(2, 8),
    }


def _hand(wrist, curl: float, side: int) -> np.ndarray:
    pts = [[wrist[0], wrist[1], 0.0]]
    for finger in range(5):
        spread = (finger - 2) * 0.012 * side
        for joint in range(1, 5):
            reach = joint * 0.018 * (1 - curl * (joint / 4) * 0.7)
            pts.append([wrist[0] + spread * joint * 0.6, wrist[1] - reach, -0.01 * joint])
    return np.array(pts[:HAND_COUNT])


def make_take(gloss: str, set_id: str, signer: str, session: str, rng: np.random.Generator) -> dict:
    body = np.random.default_rng(_seed(signer))
    shift = body.normal(0, 0.03, 2)
    scale = body.uniform(0.85, 1.15)
    speed = body.uniform(0.8, 1.2)

    reject = gloss.startswith("_")
    profile = _gloss_profile(gloss)
    noise = 0.02
    if reject:
        # What the team records as "no sign": touch the hair, scratch the side, shift in the chair.
        kind = rng.integers(3)
        profile = {
            "right": [rng.uniform([0.40, 0.02], [0.50, 0.10]), rng.uniform([0.10, 0.50], [0.20, 0.80]),
                      rng.uniform([0.33, 0.80], [0.40, 0.86])][kind],
            "left": None, "curl": rng.uniform(0, 1), "wobble": rng.uniform(0, 0.02), "freq": rng.uniform(1, 4),
        }
    target_r = profile["right"] + rng.normal(0, noise, 2)
    target_l = None if profile["left"] is None else profile["left"] + rng.normal(0, noise, 2)
    curl = float(np.clip(profile["curl"] + rng.normal(0, 0.08), 0, 1))

    centre = np.array([0.5, 0.5])
    place = lambda p: centre + (np.asarray(p) - centre) * scale + shift  # noqa: E731
    rest_r, rest_l = place([0.36, 0.88]), place([0.64, 0.88])
    sh_r, sh_l = place([0.38, 0.40]), place([0.62, 0.40])

    preroll, gesture = 0.8, 1.7 / speed * rng.uniform(0.9, 1.1)
    total = preroll + 2.5
    frames = []
    for i in range(int(total * FPS)):
        t = i / FPS
        k = (t - preroll - 0.25) / gesture
        lift = 0.0
        if 0 <= k <= 1:
            lift = (lambda e: e * e * (3 - 2 * e))(min(k / 0.3, 1) if k < 0.7 else max((1 - k) / 0.3, 0))
        wob = np.sin(k * np.pi * profile["freq"]) * profile["wobble"] * lift
        right = rest_r + (place(target_r) - rest_r) * lift + [wob, 0]
        left = rest_l if target_l is None else rest_l + (place(target_l) - rest_l) * lift - [wob, 0]
        c = 0.2 + (curl - 0.2) * lift
        j = lambda: rng.normal(0, 0.002, 2)  # noqa: E731

        pose = np.tile([0.5, 0.25, 0.0, 0.9], (POSE_COUNT, 1))
        for idx, p in {
            0: place([0.5, 0.22]), 7: place([0.55, 0.22]), 8: place([0.45, 0.22]),
            11: sh_l, 12: sh_r, 13: (sh_l + left) / 2 + [0.04, 0.06], 14: (sh_r + right) / 2 + [-0.04, 0.06],
            15: left, 16: right, 23: place([0.58, 0.9]), 24: place([0.42, 0.9]),
        }.items():
            pose[idx] = [*(p + j()), 0.0, 0.99]
        lh, rh = _hand(left, c, 1), _hand(right, c, -1)
        # Hands near the lap are often lost by the detector.
        seen_l = left[1] < 0.84 or rng.random() < 0.5
        seen_r = right[1] < 0.84 or rng.random() < 0.5
        world = lambda p: ((p - [0.5, 0.5, 0]) * [1.2, 1.2, 1]).round(4).tolist()  # noqa: E731
        frames.append({
            "t": round(t * 1000, 1),
            "pose": pose.round(4).tolist(),
            "poseWorld": None,
            "left": lh.round(4).tolist() if seen_l else None,
            "leftWorld": world(lh) if seen_l else None,
            "right": rh.round(4).tolist() if seen_r else None,
            "rightWorld": world(rh) if seen_r else None,
        })
    return {
        "version": 1, "set": set_id, "gloss": gloss, "signer": signer, "session": session,
        "source": "mock", "cueMs": preroll * 1000, "fps": FPS,
        "video": {"width": 1280, "height": 720}, "frames": frames,
    }


def write(out: Path, glosses: dict[str, list[str]], signers: list[str], sessions: list[str], reps: int, seed: int = 0) -> int:
    rng = np.random.default_rng(seed)
    count = 0
    for set_id, ids in glosses.items():
        for gloss in ids:
            for signer in signers:
                for session in sessions:
                    folder = out / "takes" / set_id / gloss / signer / session
                    folder.mkdir(parents=True, exist_ok=True)
                    for rep in range(reps):
                        take = make_take(gloss, set_id, signer, session, rng)
                        (folder / f"{1_700_000_000_000 + count}-s{rep:02d}.json").write_text(
                            json.dumps(take, separators=(",", ":")), encoding="utf-8"
                        )
                        count += 1
    return count


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--signers", type=int, default=3)
    parser.add_argument("--reps", type=int, default=10, help="per session; there are two sessions")
    args = parser.parse_args()
    vocab = json.loads((Path(__file__).resolve().parents[1] / "shared" / "vocab.json").read_text(encoding="utf-8"))
    sets = {s["id"]: [g["id"] for g in s["glosses"]] for s in vocab["sets"] if s["id"] in ("rec-n1", "rec-reject")}
    names = ["ada", "bru", "cai", "dani", "eli"][: args.signers]
    n = write(args.out, sets, names, ["t1", "t2"], args.reps)
    print(f"{n} synthetic takes in {args.out / 'takes'}")


if __name__ == "__main__":
    main()
