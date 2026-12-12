"""Landmark frames of one sign -> one fixed-length feature vector. Lane A (recognition).

Shared by training (ml/train.py) and the live server (server/app/recognition_api.py),
so the model always sees features computed the same way. Pure numpy.

Steps:
1. Frames to arrays, with NaN where MediaPipe saw nothing.
2. Body frame: origin between the shoulders, unit = shoulder width, x corrected for aspect ratio.
3. Active window: the frames where a wrist is away from its rest position.
4. Per frame: wrists and elbows in the body frame; for each hand its position, how each finger
   bends and spreads, how far the fingertips are from each other, where the palm faces, where the
   hand is from the nose and the mouth, and whether it was seen; and one hand from the other.
5. Gaps filled by interpolation, window resampled to STEPS frames, plus mean, spread and motion.

Version 2 describes the hand by angles and distances instead of its 21 raw points: the same
handshape gives the same numbers however the hand is turned, and the turn is told apart by the
palm and finger directions. Leaving one signer out on the Corpus LSC, 254 signs: 29 % -> 34 %.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

FEATURE_VERSION = 2
STEPS = 12

POSE_COUNT = 25
HAND_COUNT = 21
L_SHOULDER, R_SHOULDER = 11, 12
L_ELBOW, R_ELBOW = 13, 14
L_WRIST, R_WRIST = 15, 16
MIDDLE_MCP = 9
NOSE, MOUTH_L, MOUTH_R = 0, 9, 10
INDEX_MCP, PINKY_MCP, INDEX_TIP = 5, 17, 8
# Thumb, index, middle, ring, little: the joints of each finger from the palm out.
FINGERS = ((1, 2, 3, 4), (5, 6, 7, 8), (9, 10, 11, 12), (13, 14, 15, 16), (17, 18, 19, 20))
# Thumb tip to each other fingertip, and index tip to middle tip.
TIP_PAIRS = ((4, 8), (4, 12), (4, 16), (4, 20), (8, 12))
# The first columns of a frame are elbows and wrists: their signed motion says where the sign goes.
MOTION_COLUMNS = 8

# A wrist counts as signing when it is this many shoulder widths away from rest.
ACTIVE_DISTANCE = 0.35
REST_FRAMES = 4
PAD_FRAMES = 2


@dataclass
class Sequence:
    t: np.ndarray  # (T,) milliseconds
    pose: np.ndarray  # (T, 25, 3) x, y, z; NaN when missing
    hands: dict[str, np.ndarray]  # "left"/"right" -> (T, 21, 3) image coords; NaN when missing
    hands_world: dict[str, np.ndarray]  # same in metres, when the browser sent them


def _points(value, count: int, dims: int) -> np.ndarray:
    out = np.full((count, dims), np.nan)
    if value is None:
        return out
    arr = np.asarray(value, dtype=float)
    if arr.ndim != 2 or arr.shape[0] < count or arr.shape[1] < dims:
        return out
    return arr[:count, :dims]


def to_sequence(frames: list[dict], video: dict | None = None) -> Sequence:
    aspect = 1.0
    if video and video.get("width") and video.get("height"):
        aspect = float(video["width"]) / float(video["height"])
    t = np.array([float(f.get("t", i * 33.3)) for i, f in enumerate(frames)])
    pose = np.stack([_points(f.get("pose"), POSE_COUNT, 3) for f in frames])
    hands, world = {}, {}
    for side in ("left", "right"):
        hands[side] = np.stack([_points(f.get(side), HAND_COUNT, 3) for f in frames])
        world[side] = np.stack([_points(f.get(f"{side}World"), HAND_COUNT, 3) for f in frames])
    # Image x is a fraction of the width, y of the height: make one unit the same length in both.
    for arr in (pose, hands["left"], hands["right"]):
        arr[..., 0] *= aspect
    return Sequence(t=t, pose=pose, hands=hands, hands_world=world)


_POSE_PAIRS = [(1, 4), (2, 5), (3, 6), (7, 8), (9, 10), (11, 12), (13, 14), (15, 16), (17, 18), (19, 20), (21, 22), (23, 24)]


def mirror(seq: Sequence) -> Sequence:
    """The same signing seen in a mirror: left and right swap and x changes sign."""
    pose = seq.pose.copy()
    for a, b in _POSE_PAIRS:
        pose[:, [a, b]] = pose[:, [b, a]]
    pose[..., 0] *= -1
    hands = {side: seq.hands[other].copy() for side, other in (("left", "right"), ("right", "left"))}
    world = {side: seq.hands_world[other].copy() for side, other in (("left", "right"), ("right", "left"))}
    for arr in (*hands.values(), *world.values()):
        arr[..., 0] *= -1
    return Sequence(t=seq.t, pose=pose, hands=hands, hands_world=world)


def _body_frame(seq: Sequence) -> tuple[np.ndarray, float]:
    ls, rs = seq.pose[:, L_SHOULDER, :2], seq.pose[:, R_SHOULDER, :2]
    ok = ~(np.isnan(ls).any(1) | np.isnan(rs).any(1))
    if ok.sum() == 0:
        return np.array([0.5, 0.5]), 0.25
    origin = np.median((ls[ok] + rs[ok]) / 2, axis=0)
    width = float(np.median(np.linalg.norm(ls[ok] - rs[ok], axis=1)))
    return origin, max(width, 1e-3)


def _wrist_tracks(seq: Sequence, origin: np.ndarray, unit: float) -> np.ndarray:
    """(T, 2, 2): both wrists in the body frame, from the pose, else from the hand."""
    tracks = np.full((len(seq.t), 2, 2), np.nan)
    for i, (side, idx) in enumerate((("left", L_WRIST), ("right", R_WRIST))):
        from_pose = seq.pose[:, idx, :2]
        from_hand = seq.hands[side][:, 0, :2]
        track = np.where(np.isnan(from_pose), from_hand, from_pose)
        tracks[:, i] = (track - origin) / unit
    return tracks


def active_window(seq: Sequence, origin: np.ndarray | None = None, unit: float | None = None) -> tuple[int, int]:
    """First and last frame (inclusive) of the movement. The whole take when nothing moves."""
    if origin is None or unit is None:
        origin, unit = _body_frame(seq)
    tracks = _wrist_tracks(seq, origin, unit)
    n = len(seq.t)
    head = tracks[: max(REST_FRAMES, 1)]
    with np.errstate(all="ignore"):
        rest = np.nanmedian(head, axis=0)  # (2, 2)
    distance = np.linalg.norm(tracks - rest, axis=2)  # (T, 2)
    # A hand that only appears mid-take (it was out of the frame at rest) is moving.
    distance = np.where(np.isnan(rest).any(1)[None, :] & ~np.isnan(tracks).any(2), 1.0, distance)
    moving = np.nan_to_num(distance) > ACTIVE_DISTANCE
    active = np.flatnonzero(moving.any(1))
    if active.size == 0:
        return 0, n - 1
    return max(0, active[0] - PAD_FRAMES), min(n - 1, active[-1] + PAD_FRAMES)


def _fill(x: np.ndarray) -> np.ndarray:
    """Linear interpolation over time of every column; columns never seen become 0."""
    x = x.copy()
    idx = np.arange(len(x))
    for col in range(x.shape[1]):
        col_vals = x[:, col]
        ok = ~np.isnan(col_vals)
        if ok.all():
            continue
        if not ok.any():
            x[:, col] = 0.0
            continue
        x[:, col] = np.interp(idx, idx[ok], col_vals[ok])
    return x


def _resample(x: np.ndarray, t: np.ndarray, steps: int) -> np.ndarray:
    if len(x) == 1:
        return np.repeat(x, steps, axis=0)
    span = t[-1] - t[0]
    tt = t if span > 0 else np.arange(len(t), dtype=float)
    grid = np.linspace(tt[0], tt[-1], steps)
    return np.stack([np.interp(grid, tt, x[:, c]) for c in range(x.shape[1])], axis=1)


def _hand_points(seq: Sequence, side: str) -> np.ndarray:
    """(T, 21, 3): the hand in metric world coordinates when the browser sent them, else in the image."""
    world = seq.hands_world[side]
    use_world = ~np.isnan(world[:, 0, 0])
    return np.where(use_world[:, None, None], world, seq.hands[side])


def _unit(v: np.ndarray) -> np.ndarray:
    length = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.where(length > 1e-9, length, np.nan)


def _hand_shape(seq: Sequence, side: str) -> np.ndarray:
    """(T, 63): hand points relative to the wrist, in palm lengths. Prefers metric world coords."""
    pts = _hand_points(seq, side)
    rel = pts - pts[:, :1, :]
    palm = np.linalg.norm(rel[:, MIDDLE_MCP, :], axis=1)
    palm = np.where(palm > 1e-6, palm, np.nan)
    return (rel / palm[:, None, None]).reshape(len(pts), -1)


def _finger_angles(pts: np.ndarray) -> np.ndarray:
    """(T, 19): the bend at each finger joint and the spread between neighbouring fingers, as cosines."""
    out, roots = [], []
    for chain in FINGERS:
        joints = (0, *chain)
        bones = [_unit(pts[:, joints[i + 1]] - pts[:, joints[i]]) for i in range(4)]
        out += [(a * b).sum(-1) for a, b in zip(bones, bones[1:])]
        roots.append(bones[1])
    out += [(a * b).sum(-1) for a, b in zip(roots, roots[1:])]
    return np.stack(out, axis=1)


def _tip_distances(pts: np.ndarray) -> np.ndarray:
    """(T, 5): how far the fingertips are from each other, in palm lengths (pinches, closed hands)."""
    palm = np.linalg.norm(pts[:, MIDDLE_MCP] - pts[:, 0], axis=1)
    palm = np.where(palm > 1e-9, palm, np.nan)
    return np.stack([np.linalg.norm(pts[:, a] - pts[:, b], axis=1) / palm for a, b in TIP_PAIRS], axis=1)


def _orientation(pts: np.ndarray, side: str) -> np.ndarray:
    """(T, 6): where the palm faces and where the fingers point, as unit vectors."""
    normal = np.cross(pts[:, INDEX_MCP] - pts[:, 0], pts[:, PINKY_MCP] - pts[:, 0])
    if side == "left":
        normal = -normal  # so both palms face the same way for the same number
    return np.concatenate([_unit(normal), _unit(pts[:, MIDDLE_MCP] - pts[:, 0])], axis=1)


def per_frame(seq: Sequence, whole: bool = False) -> tuple[np.ndarray, slice]:
    """(T, D) per-frame features for the active window, gaps not yet filled.

    whole=True keeps every frame: for signs cut from continuous signing (the Corpus LSC),
    which already start and end at the annotated boundaries and never rest in between.
    """
    origin, unit = _body_frame(seq)
    lo, hi = (0, len(seq.t) - 1) if whole else active_window(seq, origin, unit)
    window = slice(lo, hi + 1)

    def body(points: np.ndarray) -> np.ndarray:
        return (points[:, :2] - origin) / unit

    parts = [body(seq.pose[:, idx]) for idx in (L_ELBOW, R_ELBOW, L_WRIST, R_WRIST)]
    nose = body(seq.pose[:, NOSE])
    mouth = body((seq.pose[:, MOUTH_L] + seq.pose[:, MOUTH_R]) / 2)
    centres = {}
    for side in ("left", "right"):
        hand = seq.hands[side]
        pts = _hand_points(seq, side)
        seen = ~np.isnan(hand[:, 0, 0])
        centre, tip = body(hand[:, MIDDLE_MCP]), body(hand[:, INDEX_TIP])
        centres[side] = centre
        parts.append(body(hand[:, 0]))  # where the hand is
        parts.append(_finger_angles(pts))  # what shape it makes
        parts.append(_tip_distances(pts))
        parts.append(seen[:, None].astype(float))
        parts.append(_orientation(pts, side))  # how it is turned
        for place in (nose, mouth):  # where it is on the face
            parts.append(centre - place)
            parts.append(np.linalg.norm(tip - place, axis=1, keepdims=True))
    between = centres["right"] - centres["left"]
    parts += [between, np.linalg.norm(between, axis=1, keepdims=True)]
    return np.concatenate(parts, axis=1)[window], window


def extract(frames: list[dict], video: dict | None = None, whole: bool = False, mirrored: bool = False) -> np.ndarray:
    """One take or one live segment -> feature vector of fixed length."""
    seq = to_sequence(frames, video)
    if mirrored:
        seq = mirror(seq)
    x, window = per_frame(seq, whole)
    t = seq.t[window]
    x = _fill(x)
    steps = _resample(x, t, STEPS)
    velocity = np.diff(steps, axis=0)
    duration = np.array([(t[-1] - t[0]) / 1000.0 if len(t) > 1 else 0.0])
    return np.concatenate(
        [
            steps.ravel(),
            x.mean(axis=0),
            x.std(axis=0),
            np.abs(velocity).mean(axis=0),
            duration,
            velocity[:, :MOTION_COLUMNS].ravel(),
        ]
    ).astype(np.float32)


PER_HAND = 2 + 19 + len(TIP_PAIRS) + 1 + 6 + 2 * (2 + 1)
PER_FRAME = 4 * 2 + 2 * PER_HAND + 3


def feature_size() -> int:
    return PER_FRAME * STEPS + PER_FRAME * 3 + 1 + MOTION_COLUMNS * (STEPS - 1)


def quality(frames: list[dict], video: dict | None = None, whole: bool = False) -> dict:
    """Numbers that tell a good take from a bad one, for the dataset report."""
    seq = to_sequence(frames, video)
    origin, unit = _body_frame(seq)
    lo, hi = (0, len(seq.t) - 1) if whole else active_window(seq, origin, unit)
    n = len(seq.t)
    win = slice(lo, hi + 1)
    hands_seen = {
        side: float((~np.isnan(seq.hands[side][win, 0, 0])).mean()) for side in ("left", "right")
    }
    pose_seen = float((~np.isnan(seq.pose[:, L_SHOULDER, 0])).mean())
    duration = (seq.t[hi] - seq.t[lo]) / 1000.0 if hi > lo else 0.0
    moved = not (lo == 0 and hi == n - 1)
    return {
        "frames": n,
        "activeFrames": hi - lo + 1,
        "activeSeconds": round(float(duration), 2),
        "moved": moved,
        "poseSeen": round(pose_seen, 2),
        "leftSeen": round(hands_seen["left"], 2),
        "rightSeen": round(hands_seen["right"], 2),
    }
