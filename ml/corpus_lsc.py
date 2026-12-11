"""Corpus LSC (IEC) -> isolated sign takes for recognition. Lane A.

The IEC corpus (CC BY 4.0, https://corpuslsc.iec.cat) has spontaneous signing videos with
ELAN files (.eaf) that time-align a gloss for every sign of the active hand. Cutting each
gloss out of its video gives isolated examples of hundreds of signs, from many signers.

    uv run --project server python ml/corpus_lsc.py glosses             # gloss counts from data/corpus_lsc/raw/**/*.eaf
    uv run --project server python ml/corpus_lsc.py extract [--min 20]   # cut, extract landmarks, write takes

Takes are written as data/takes/corpus/<GLOSS>/<signer>/<video>/<id>.json, the layout of the
recording tool, so ml/train.py, the dataset report and the Provar page work unchanged.
Attribution: Institut d'Estudis Catalans (2025), Corpus de referència de la LSC, DOI 10.2436/10.2500.22.1.
"""

from __future__ import annotations

import re
import unicodedata
import xml.etree.ElementTree as ET
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CORPUS = REPO / "data" / "corpus_lsc"
ACTIVE_TIER = re.compile(r"^Glossa m[aà] activa", re.I)

# Not lexical signs: pointing, gestures, classifiers, fingerspelling, palm-up, unclear.
SKIP = re.compile(r"^(IX|G\b|G_|G-|CL|DS|DACT|DL|PU|INDEX|NUM|\?|XXX|#|INCOMPREN)", re.I)


def normalise(raw: str) -> str | None:
    """'1VEURE3-2_rep (1m)' -> 'VEURE'. None for what is not a lexical sign."""
    text = (raw or "").strip()
    if not text or text.startswith(("g ", "g\"", "g'", "G ")) or '"' in text:
        return None
    text = re.sub(r"\(.*?\)|\[.*?\]", "", text)  # (1m), [comment]
    text = text.split("_")[0]  # variant suffixes: _SSI, _antiga
    text = text.replace("+", "-").replace("^", "-").strip(" -")
    # Agreement digits around a verb (1DONAR3 -> DONAR); handshape changes (5>A) are form notes.
    parts = [re.sub(r"^\d+(?=[^\d])|(?<=[^\d])\d+$", "", p) for p in text.split("-") if p and ">" not in p]
    parts = [p for p in parts if re.fullmatch(r"[A-Za-zÀ-ÿ·']+|\d+[a-zA-Z]?", p)]
    # Drop trailing form markers: handshapes (5, 7, B, Q, 0e, 2d...), repetition, movement notes.
    marker = re.compile(r"^(\d+[a-z]?|[a-z]\d?|rep|mm|ext|mov|simple|doblat|cara|baix|alt|contacte|polze|cor)$", re.I)
    while len(parts) > 1 and marker.match(parts[-1]):
        parts.pop()
    if not parts:
        return None
    gloss = "-".join(parts).upper()
    if SKIP.match(gloss) or len(gloss) < 2 or not re.fullmatch(r"[A-ZÀ-Ü·'][A-ZÀ-Ü·'-]*[A-ZÀ-Ü]", gloss):
        return None
    return gloss


def slug(gloss: str) -> str:
    """Gloss id usable in a path: accents removed, A-Z 0-9 _ - only (see server/app/storage.py)."""
    text = unicodedata.normalize("NFKD", gloss).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9_-]", "_", text)[:40] or "X"


@dataclass
class Token:
    eaf: Path
    video: str  # file name of the video in data/corpus_lsc/files.json
    speaker: int  # 0 or 1: which of the two people in a split-screen video
    signer: str
    gloss: str
    raw: str
    start_ms: int
    end_ms: int


def media_names(root: ET.Element) -> list[str]:
    return [m.get("MEDIA_URL", "").replace("\\", "/").rsplit("/", 1)[-1] for m in root.iter("MEDIA_DESCRIPTOR")]


def read_eaf(path: Path, available: set[str] | None = None) -> list[Token]:
    """Active-hand glosses of one file, with the video they were annotated on.

    Videos are split screens with both people; extract_video works out which half is whom.
    """
    root = ET.parse(path).getroot()
    media = [m for m in media_names(root) if m.lower().endswith(".mp4")]
    if available is not None:
        media = [m for m in media if m in available] or media
    video = media[0] if media else ""
    slots = {s.get("TIME_SLOT_ID"): int(s.get("TIME_VALUE")) for s in root.iter("TIME_SLOT") if s.get("TIME_VALUE")}
    # File names look like "CORPUS 00005b BN.eaf" or "CORPUS 00001 BF+DV.eaf": the codes are the signers.
    codes = re.split(r"[ +_-]+", path.stem.split(" ", 2)[-1]) if path.stem.count(" ") >= 2 else [path.stem]
    tokens = []
    for tier in root.iter("TIER"):
        tier_id = tier.get("TIER_ID", "")
        if not ACTIVE_TIER.match(tier_id):
            continue
        speaker = 0 if tier_id.rstrip().endswith("S1") else 1
        signer = codes[speaker] if speaker < len(codes) else f"{path.stem}-S{speaker + 1}"
        for ann in tier.iter("ALIGNABLE_ANNOTATION"):
            a, b = slots.get(ann.get("TIME_SLOT_REF1")), slots.get(ann.get("TIME_SLOT_REF2"))
            value = ann.findtext("ANNOTATION_VALUE") or ""
            gloss = normalise(value)
            if gloss and a is not None and b is not None and 150 <= b - a <= 3000:
                tokens.append(Token(path, video, speaker, slug(signer), gloss, value, a, b))
    return tokens


def all_tokens(raw_dir: Path = CORPUS / "raw") -> list[Token]:
    import json

    listing = CORPUS / "files.json"
    available = {f["path"] for f in json.loads(listing.read_text())} if listing.is_file() else None
    tokens = []
    for path in sorted(raw_dir.rglob("*.eaf")):
        try:
            tokens += read_eaf(path, available)
        except ET.ParseError as exc:
            print(f"skip {path.name}: {exc}")
    return tokens


def gloss_table(tokens: list[Token]) -> list[tuple[str, int, int]]:
    """(gloss, examples, signers), most frequent first."""
    count = Counter(t.gloss for t in tokens)
    signers: dict[str, set[str]] = {}
    for t in tokens:
        signers.setdefault(t.gloss, set()).add(t.signer)
    return [(g, n, len(signers[g])) for g, n in count.most_common()]


# --- Extraction -------------------------------------------------------------------------

PAD_BEFORE_MS = 500  # rest-like context before the sign, as the recorder's preroll
PAD_AFTER_MS = 300


def _frame(pose, hands, assign_hands, t: float) -> dict:
    from landmarks import LEFT_WRIST, POSE_COUNT, RIGHT_WRIST

    r = lambda v: round(float(v), 4)  # noqa: E731
    pose_image = pose.pose_landmarks[0] if pose.pose_landmarks else None
    pose_world = pose.pose_world_landmarks[0] if pose.pose_world_landmarks else None
    wrists = [(h[0].x, h[0].y) for h in hands.hand_landmarks]
    labels = [(h[0].category_name if h else "") for h in hands.handedness]
    left, right = assign_hands(
        wrists,
        labels,
        (pose_image[LEFT_WRIST].x, pose_image[LEFT_WRIST].y) if pose_image else None,
        (pose_image[RIGHT_WRIST].x, pose_image[RIGHT_WRIST].y) if pose_image else None,
    )

    def hand(i, world=False):
        if i is None:
            return None
        src = hands.hand_world_landmarks[i] if world else hands.hand_landmarks[i]
        return [[r(p.x), r(p.y), r(p.z)] for p in src]

    return {
        "t": round(t, 1),
        "pose": [[r(p.x), r(p.y), r(p.z), r(p.visibility or 0)] for p in pose_image[:POSE_COUNT]] if pose_image else None,
        "poseWorld": [[r(p.x), r(p.y), r(p.z)] for p in pose_world[:POSE_COUNT]] if pose_world else None,
        "left": hand(left),
        "leftWorld": hand(left, True),
        "right": hand(right),
        "rightWorld": hand(right, True),
    }


def _quiet() -> None:
    """MediaPipe prints pages of model-loading logs per tracker; keep the worker's stderr clean."""
    import os

    os.environ.setdefault("GLOG_minloglevel", "2")
    os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
    devnull = os.open(os.devnull, os.O_WRONLY)
    os.dup2(devnull, 2)


def _split_x(image) -> int | None:
    """Column of the black bar between the two halves of a split screen, or None."""
    import numpy as np

    gray = image.mean(axis=2)
    w = gray.shape[1]
    band = gray[:, int(w * 0.35) : int(w * 0.65)].mean(axis=0)
    i = int(band.argmin())
    if band[i] < 25 and gray.mean() > 50:
        return int(w * 0.35) + i
    return None


def _crop(image, half):
    if half is None:
        return image
    x = _split_x(image) or image.shape[1] // 2
    return image[:, :x] if half == "L" else image[:, x:]


def _speaker_halves(capture, fps: float, tokens: list[dict], pose_options) -> dict[int, str | None]:
    """Which half of a split screen each annotated speaker is in: the half whose wrists move
    during that speaker's glosses. None when the video is not split."""
    import cv2
    import mediapipe as mp
    import numpy as np
    from mediapipe.tasks.python import vision

    capture.set(cv2.CAP_PROP_POS_MSEC, tokens[len(tokens) // 2]["start_ms"])
    ok, probe = capture.read()
    capture.set(cv2.CAP_PROP_POS_FRAMES, 0)
    speakers = sorted({t["speaker"] for t in tokens})
    if not ok or _split_x(probe) is None:
        return {s: None for s in speakers}
    result = {}
    for speaker in speakers:
        sample = [t for t in tokens if t["speaker"] == speaker]
        sample = sample[:: max(1, len(sample) // 3)][:3]
        motion = {"L": [], "R": []}
        for half in ("L", "R"):
            with vision.PoseLandmarker.create_from_options(
                vision.PoseLandmarkerOptions(base_options=pose_options.base_options, running_mode=vision.RunningMode.IMAGE, num_poses=1)
            ) as model:
                for t in sample:
                    wrists = []
                    for ms in np.linspace(t["start_ms"], t["end_ms"], 3):
                        capture.set(cv2.CAP_PROP_POS_MSEC, float(ms))
                        ok, image = capture.read()
                        if not ok:
                            continue
                        rgb = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(_crop(image, half), cv2.COLOR_BGR2RGB))
                        pose = model.detect(rgb)
                        if pose.pose_landmarks:
                            p = pose.pose_landmarks[0]
                            wrists.append([p[15].x, p[15].y, p[16].x, p[16].y, -min(p[15].y, p[16].y)])
                    if len(wrists) >= 2:
                        w = np.array(wrists)
                        # Movement of the wrists plus how high the highest hand is (signing hands are up).
                        motion[half].append(float(np.abs(np.diff(w[:, :4], axis=0)).sum() + w[:, 4].mean()))
        score = {h: (np.mean(v) if v else -1e9) for h, v in motion.items()}
        result[speaker] = max(score, key=score.get)
    capture.set(cv2.CAP_PROP_POS_FRAMES, 0)
    return result


def extract_video(job: tuple[str, list[dict], str]) -> tuple[str, int, str]:
    """One video: run the trackers only inside the gloss windows and write one take per gloss.

    job = (video path, tokens as dicts, takes root). Returns (video, takes written, error).
    """
    import json

    import cv2
    import mediapipe as mp
    from mediapipe.tasks import python as mp_tasks
    from mediapipe.tasks.python import vision

    from landmarks import MODELS, assign_hands

    video_path, tokens, takes_root = job
    _quiet()
    capture = cv2.VideoCapture(video_path)
    if not capture.isOpened():
        return video_path, 0, "cannot open"
    fps = capture.get(cv2.CAP_PROP_FPS) or 25.0
    if not 1 <= fps <= 120:
        fps = 25.0
    windows = sorted(
        ((max(0, t["start_ms"] - PAD_BEFORE_MS), t["end_ms"] + PAD_AFTER_MS, i) for i, t in enumerate(tokens)),
    )
    collected: dict[int, list[dict]] = {i: [] for i in range(len(tokens))}
    pose_options = vision.PoseLandmarkerOptions(
        base_options=mp_tasks.BaseOptions(model_asset_path=str(MODELS / "pose_landmarker_full.task")),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
    )
    hand_options = vision.HandLandmarkerOptions(
        base_options=mp_tasks.BaseOptions(model_asset_path=str(MODELS / "hand_landmarker.task")),
        running_mode=vision.RunningMode.VIDEO,
        num_hands=2,
        min_hand_detection_confidence=0.3,
        min_hand_presence_confidence=0.3,
        min_tracking_confidence=0.3,
    )
    halves = _speaker_halves(capture, fps, tokens, pose_options)
    stride = 2 if fps > 20 else 1
    width = height = 0
    last_end = max(w[1] for w in windows) if windows else 0
    models = {
        half: (vision.PoseLandmarker.create_from_options(pose_options), vision.HandLandmarker.create_from_options(hand_options))
        for half in set(halves.values())
    }
    try:
        index = 0
        first_open = 0
        while True:
            t = index * 1000 / fps
            if t > last_end:
                break
            ok = capture.grab()
            if not ok:
                break
            while first_open < len(windows) and windows[first_open][1] < t:
                first_open += 1
            inside = [w for w in windows[first_open:] if w[0] <= t <= w[1]]
            # Half the frame rate is plenty: features resample each sign to a fixed number of steps.
            if inside and index % stride == 0:
                ok, image = capture.retrieve()
                if not ok:
                    break
                full = image
                stamp = int(round(t))
                for half in sorted({halves.get(tokens[i]["speaker"]) for _s, _e, i in inside}, key=str):
                    image = _crop(full, half)
                    height, width = image.shape[:2]
                    if height != 720:
                        image = cv2.resize(image, None, fx=720 / height, fy=720 / height,
                                           interpolation=cv2.INTER_AREA if height > 720 else cv2.INTER_CUBIC)
                    rgb = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
                    frame = _frame(models[half][0].detect_for_video(rgb, stamp), models[half][1].detect_for_video(rgb, stamp), assign_hands, t)
                    for start, _end, i in inside:
                        if halves.get(tokens[i]["speaker"]) == half:
                            collected[i].append(dict(frame, t=round(t - start, 1)))
            index += 1
    finally:
        for pose_model, hand_model in models.values():
            pose_model.close()
            hand_model.close()
    capture.release()

    written = 0
    for i, token in enumerate(tokens):
        frames = collected[i]
        if len(frames) < 5:
            continue
        cue = min(PAD_BEFORE_MS, token["start_ms"])
        take = {
            "version": 1, "set": "corpus", "gloss": token["gloss_id"], "signer": token["signer"],
            "session": token["session"], "source": "camera", "cueMs": cue, "fps": round(fps / stride, 1),
            "video": {"width": width, "height": height}, "frames": frames,
            "corpus": {"video": Path(video_path).name, "startMs": token["start_ms"], "endMs": token["end_ms"],
                       "raw": token["raw"], "gloss": token["gloss"], "half": halves.get(token["speaker"])},
        }
        folder = Path(takes_root) / "corpus" / token["gloss_id"] / token["signer"] / token["session"]
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{token['start_ms']:08d}-{i:04d}.json").write_text(json.dumps(take, separators=(",", ":")), encoding="utf-8")
        written += 1
    return video_path, written, ""


def main(argv: list[str] | None = None) -> int:
    import argparse
    import json
    import os
    from concurrent.futures import ProcessPoolExecutor, as_completed

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["glosses", "extract"])
    parser.add_argument("--min", type=int, default=20, help="keep glosses with at least this many examples")
    parser.add_argument("--max-per-gloss", type=int, default=150, help="cap very frequent glosses")
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) - 2))
    parser.add_argument("--takes", type=Path, default=REPO / "data")
    args = parser.parse_args(argv)

    tokens = all_tokens()
    table = gloss_table(tokens)
    keep = {g for g, n, _ in table if n >= args.min}
    if args.command == "glosses":
        print(f"{len(tokens)} exemples, {len(table)} glosses, {len(keep)} amb {args.min} o més")
        for g, n, s in table:
            if n >= args.min:
                print(f"{g:30} {n:5} exemples {s:3} persones")
        return 0

    raw_dir = CORPUS / "raw"
    videos = {p.name: p for p in raw_dir.rglob("*.mp4")}
    seen: Counter = Counter()
    by_video: dict[str, list[dict]] = {}
    missing = set()
    for t in tokens:
        if t.gloss not in keep or seen[t.gloss] >= args.max_per_gloss:
            continue
        path = videos.get(t.video)
        if path is None:
            missing.add(t.video)
            continue
        seen[t.gloss] += 1
        by_video.setdefault(str(path), []).append(
            {"gloss": t.gloss, "gloss_id": slug(t.gloss), "raw": t.raw, "signer": t.signer, "speaker": t.speaker,
             "session": slug(Path(t.video).stem)[-40:], "start_ms": t.start_ms, "end_ms": t.end_ms}
        )
    # Skip videos already done (any take from them exists).
    done = set()
    corpus_takes = args.takes / "takes" / "corpus"
    if corpus_takes.is_dir():
        for p in corpus_takes.glob("*/*/*"):
            done.add(p.name)
    jobs = [(v, toks, str(args.takes / "takes")) for v, toks in by_video.items()
            if slug(Path(v).stem)[-40:] not in done]
    print(f"{sum(len(j[1]) for j in jobs)} exemples de {len(keep)} signes en {len(jobs)} vídeos "
          f"({len(missing)} vídeos encara no baixats, {len(by_video) - len(jobs)} ja fets)", flush=True)
    total = 0
    with ProcessPoolExecutor(args.workers) as pool:
        futures = [pool.submit(extract_video, job) for job in jobs]
        for n, future in enumerate(as_completed(futures), 1):
            video, written, error = future.result()
            total += written
            print(f"[{n}/{len(jobs)}] {Path(video).name}: {written} preses {error}", flush=True)
    print(f"{total} preses escrites a {args.takes / 'takes' / 'corpus'}")
    return 0


if __name__ == "__main__":
    import sys

    sys.path.insert(0, str(Path(__file__).resolve().parent))
    raise SystemExit(main())
