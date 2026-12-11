"""Turns raw landmark frames into avatar clips.

A clip is expressed in body units: origin at the midpoint between the shoulders,
one unit equal to the shoulder width, y pointing down. That makes clips from
different videos, cameras and signers line up on the same avatar.
"""

from __future__ import annotations

import math
import statistics

LEFT_SHOULDER, RIGHT_SHOULDER, NOSE = 11, 12, 0
LEFT_WRIST, RIGHT_WRIST = 15, 16
CLIP_FPS = 30
MAX_GAP_FRAMES = 8
PAD_FRAMES = 3


class UnusableClip(ValueError):
    """The video does not contain enough of the signer to build a clip."""


def relaxed_hand(side: int) -> list[list[float]]:
    """A neutral hand hanging from the wrist, for arms whose hand was never detected.

    side is +1 for the signer's left hand (drawn on the right of the image) and -1 for the right.
    """
    points = [[0.0, 0.0, 0.0]]
    for finger in range(5):
        spread = (finger - 2) * 0.035 * side
        length = 0.07 if finger == 0 else 0.1
        for joint in range(1, 5):
            points.append([spread * (0.6 + joint * 0.2), length * joint, 0.0])
    return points


def _lerp(a, b, k):
    return [[pa + (pb - pa) * k for pa, pb in zip(qa, qb)] for qa, qb in zip(a, b)]


def _fill(track: list, max_gap: int) -> list:
    """Linear interpolation across short runs of missing values."""
    filled = list(track)
    known = [i for i, value in enumerate(track) if value is not None]
    for a, b in zip(known, known[1:]):
        if 1 < b - a <= max_gap + 1:
            for i in range(a + 1, b):
                filled[i] = _lerp(track[a], track[b], (i - a) / (b - a))
    return filled


def _smooth(track: list) -> list:
    """Three-frame moving average, leaving the two ends untouched."""
    out = list(track)
    for i in range(1, len(track) - 1):
        a, b, c = track[i - 1], track[i], track[i + 1]
        out[i] = [[(x + 2 * y + z) / 4 for x, y, z in zip(pa, pb, pc)] for pa, pb, pc in zip(a, b, c)]
    return out


def _resample(track: list, source_fps: float, target_fps: float) -> list:
    if len(track) < 2 or abs(source_fps - target_fps) < 0.5:
        return track
    duration = (len(track) - 1) / source_fps
    count = max(2, int(round(duration * target_fps)) + 1)
    out = []
    for i in range(count):
        position = min(len(track) - 1, i / target_fps * source_fps)
        low = int(math.floor(position))
        high = min(len(track) - 1, low + 1)
        out.append(_lerp(track[low], track[high], position - low))
    return out


def build_clip(extracted: dict) -> dict:
    """extracted is the output of landmarks.extract or a recorded take."""
    frames = extracted["frames"]
    video = extracted.get("video") or {"width": 1280, "height": 720}
    width, height = video["width"], video["height"]
    posed = [f for f in frames if f["pose"]]
    if len(posed) < max(5, len(frames) // 2):
        raise UnusableClip("the body is not visible in most frames")

    def pixels(point):
        return point[0] * width, point[1] * height

    centres_x, centres_y, widths = [], [], []
    for frame in posed:
        lx, ly = pixels(frame["pose"][LEFT_SHOULDER])
        rx, ry = pixels(frame["pose"][RIGHT_SHOULDER])
        centres_x.append((lx + rx) / 2)
        centres_y.append((ly + ry) / 2)
        widths.append(math.hypot(lx - rx, ly - ry))
    cx, cy, unit = statistics.median(centres_x), statistics.median(centres_y), statistics.median(widths)
    if unit < 4:
        raise UnusableClip("the signer is too small in the frame")

    def body(points):
        if points is None:
            return None
        return [[(p[0] * width - cx) / unit, (p[1] * height - cy) / unit, p[2] * width / unit] for p in points]

    pose = _fill([body(f["pose"]) for f in frames], MAX_GAP_FRAMES)
    detected = {"left": [f["left"] is not None for f in frames], "right": [f["right"] is not None for f in frames]}
    hands = {side: _fill([body(f[side]) for f in frames], MAX_GAP_FRAMES) for side in ("left", "right")}

    any_hand = [i for i in range(len(frames)) if detected["left"][i] or detected["right"][i]]
    if not any_hand:
        raise UnusableClip("no hand was detected")
    start = max(0, any_hand[0] - PAD_FRAMES)
    end = min(len(frames) - 1, any_hand[-1] + PAD_FRAMES)

    # Frames without a body cannot be placed: hold the nearest known body.
    last = next(p for p in pose if p is not None)
    for i, value in enumerate(pose):
        if value is None:
            pose[i] = last
        else:
            last = value

    # A hand that is missing keeps its last known shape and follows the body's wrist.
    for side, wrist_index, sign in (("left", LEFT_WRIST, 1), ("right", RIGHT_WRIST, -1)):
        track = hands[side]
        known = [i for i, value in enumerate(track) if value is not None]
        for i in range(len(track)):
            if track[i] is not None:
                continue
            if known:
                nearest = min(known, key=lambda k: abs(k - i))
                shape = [[p[0] - track[nearest][0][0], p[1] - track[nearest][0][1], p[2]] for p in track[nearest]]
            else:
                shape = relaxed_hand(sign)
            wrist = pose[i][wrist_index]
            track[i] = [[wrist[0] + p[0], wrist[1] + p[1], p[2]] for p in shape]

    fps = float(extracted.get("fps") or CLIP_FPS)
    span = slice(start, end + 1)
    tracks = {
        "pose": _resample(_smooth(pose[span]), fps, CLIP_FPS),
        "left": _resample(_smooth(hands["left"][span]), fps, CLIP_FPS),
        "right": _resample(_smooth(hands["right"][span]), fps, CLIP_FPS),
    }
    count = len(tracks["pose"])
    if count < 4:
        raise UnusableClip("the sign is too short")

    def rounded(points):
        return [[round(v, 3) for v in p] for p in points]

    total = end - start + 1
    return {
        "fps": CLIP_FPS,
        "durationMs": round((count - 1) * 1000 / CLIP_FPS),
        "frames": [
            {"pose": rounded(tracks["pose"][i]), "left": rounded(tracks["left"][i]), "right": rounded(tracks["right"][i])}
            for i in range(count)
        ],
        "quality": {
            "left": round(sum(detected["left"][span]) / total, 2),
            "right": round(sum(detected["right"][span]) / total, 2),
            "sourceFps": fps,
            "sourceHeight": height,
        },
    }
