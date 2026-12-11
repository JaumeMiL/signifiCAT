"""Turns raw landmark frames into avatar clips.

A clip is the part of a video where the hands are actually signing, expressed in
body units: origin at the midpoint between the shoulders, one unit equal to the
shoulder width, y pointing down. That makes clips from different videos, cameras
and signers line up on the same avatar.

Clip format (version 2), all coordinates as integers in thousandths of a unit:

    fps, count, durationMs, scale
    hands   "right" or "both": which arms take part. One-handed signs are always
            stored on the right arm; a left-handed source is mirrored.
    pose    count x 13 points x (x, y), in the order of CLIP_POSE
    right   count x 21 points x (x, y, z)
    left    the same, or null when the left arm rests
    hold    [first, last] frame of the part where the hand is furthest from rest
    still   true when the hand stays in one place during the hold (a static handshape)
    steady  [first, last] frame of the calmest third of a second in which the hand
            was really seen: the best picture of a static handshape

The approach from rest and the return to rest are cut out: the player makes its
own transitions, which is what lets it chain signs without going back to rest.

Version 3 is version 2 plus an optional block for 3D avatars. Nothing of version 2
changes and "v" stays 2, so readers that ignore the block keep working:

    world   {"v": 3, "scale": 1000, "yaw": degrees, "pose": [...], "right": [...], "left": [...] | null}
            Real-world coordinates in millimetres, same frames as the 2D tracks.
            Axes: x to the right of the picture (the signer's left), y down, z away from
            the viewer (a hand held out in front of the chest has negative z).
            pose    count x 15 points x (x, y, z), in the order of WORLD_POSE (the 13 points
                    of version 2, then leftHip and rightHip); origin between the shoulders
            right   count x 21 points x (x, y, z), each measured from that hand's own wrist
            left    the same, or null when the left arm rests
            yaw     how far the signer of the video stood turned; it has already been
                    taken out, so the shoulders are square to the viewer
"""

from __future__ import annotations

import math
import statistics

# MediaPipe pose points kept in a clip, in this order.
CLIP_POSE = [0, 2, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
CLIP_POSE_NAMES = [
    "nose", "leftEye", "rightEye", "leftEar", "rightEar", "mouthLeft", "mouthRight",
    "leftShoulder", "rightShoulder", "leftElbow", "rightElbow", "leftWrist", "rightWrist",
]  # fmt: skip

# The same points, then the hips, for the 3D block.
WORLD_POSE = CLIP_POSE + [23, 24]
WORLD_POSE_NAMES = CLIP_POSE_NAMES + ["leftHip", "rightHip"]
# Pairs of MediaPipe pose points that trade places when a clip is mirrored.
MIRROR_PAIRS = ((11, 12), (13, 14), (15, 16), (2, 5), (7, 8), (9, 10), (1, 4), (3, 6), (23, 24))
MAX_YAW = math.radians(70)

LEFT_SHOULDER, RIGHT_SHOULDER = 11, 12
WRIST = {"left": 15, "right": 16}
CLIP_FPS = 25
SCALE = 1000
MAX_GAP_FRAMES = 8
PAD_FRAMES = 1
# The clip keeps the frames in which a signing hand is beyond this share of its furthest reach.
# Lower values keep more of the way up from rest and back down.
SIGNING_REACH = 0.6
# An arm takes part in the sign when its wrist gets this far from where it rests (body units).
ACTIVE_DISTANCE = 0.35
# A hand is "still" when its wrist stays within this distance during the hold.
STILL_DISTANCE = 0.15
STEADY_FRAMES = 8


class UnusableClip(ValueError):
    """The video does not contain enough of the signer to build a clip."""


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
    """Three-frame weighted average, leaving the two ends untouched."""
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


def _distance(a, b) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _rest_point(positions: list) -> list[float]:
    """Where a wrist rests: the middle of its lowest positions."""
    lowest = sorted(p[1] for p in positions)[int(len(positions) * 0.9)]
    low = [p for p in positions if p[1] >= lowest - 0.1]
    return [statistics.median(p[0] for p in low), statistics.median(p[1] for p in low)]


def _flat(track: list) -> list[int]:
    return [int(round(value * SCALE)) for points in track for point in points for value in point]


def _hold_nearest(track: list) -> list | None:
    """Fills every missing value with the nearest known one. None when nothing is known."""
    known = [i for i, value in enumerate(track) if value is not None]
    if not known:
        return None
    return [value if value is not None else track[min(known, key=lambda k: abs(k - i))] for i, value in enumerate(track)]


def _world_tracks(frames: list, active: dict, mirrored: bool) -> dict | None:
    """Body and hands in metres for every frame, squared to the viewer. None without 3D data.

    `active` says which arms take part, by the signer's own side (before any mirroring).
    """
    body = _hold_nearest(_fill([f.get("poseWorld") for f in frames], MAX_GAP_FRAMES))
    if body is None or any(len(points) <= max(WORLD_POSE) for points in body):
        return None
    # The signer may stand turned: measure it on the shoulders and take it out.
    yaws = [math.atan2(p[LEFT_SHOULDER][2] - p[RIGHT_SHOULDER][2], p[LEFT_SHOULDER][0] - p[RIGHT_SHOULDER][0]) for p in body]
    yaw = max(-MAX_YAW, min(MAX_YAW, statistics.median(yaws)))
    cos, sin = math.cos(yaw), math.sin(yaw)
    centre = [statistics.median((p[LEFT_SHOULDER][k] + p[RIGHT_SHOULDER][k]) / 2 for p in body) for k in range(3)]

    def square(point, origin):
        x, y, z = point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]
        return [x * cos + z * sin, y, -x * sin + z * cos]

    pose = [[square(point, centre) for point in points] for points in body]
    hands: dict[str, list | None] = {}
    for side in ("left", "right"):
        track = _hold_nearest(_fill([f.get(side + "World") for f in frames], MAX_GAP_FRAMES)) if active[side] else None
        hands[side] = None if track is None else [[square(point, hand[0]) for point in hand] for hand in track]
    if any(active[side] and hands[side] is None for side in active):
        return None
    if mirrored:
        flipped = []
        for points in pose:
            swapped = [[-p[0], p[1], p[2]] for p in points]
            for a, b in MIRROR_PAIRS:
                swapped[a], swapped[b] = swapped[b], swapped[a]
            flipped.append(swapped)
        pose = flipped

        def flip(track):
            return None if track is None else [[[-p[0], p[1], p[2]] for p in hand] for hand in track]

        hands = {"left": flip(hands["right"]), "right": flip(hands["left"])}
    return {"pose": [[points[j] for j in WORLD_POSE] for points in pose], "left": hands["left"], "right": hands["right"],
            "yaw": round(math.degrees(yaw), 1)}


# Arm bones in shoulder widths. Measured on the picture tracks of the three sources: the
# 95th percentile of the seen length, since an arm is never seen longer than it is.
UPPER_ARM = 0.92
FOREARM = 0.86
# The 3D model only decides which way a bone leans. Below this difference (metres) it is not trusted fully.
LEAN_MARGIN = 0.03
# The face ends this far (metres) behind the tip of the nose: hands stop there.
FACE_DEPTH = 0.015
# A hand seen over the head is taken to be touching it. So is one seen beside it: surely up to
# CONTACT_SURE (metres) from its outline, and less and less so up to CONTACT_BAND.
CONTACT_SURE, CONTACT_BAND = 0.02, 0.06
# The head, in distances between the ears: half its width, half its height, how far above the ears
# its middle is, and how far ahead of them (as a share of the way to the nose).
HEAD_WIDE, HEAD_TALL, HEAD_RAISED, HEAD_AHEAD = 0.58, 0.8, 0.1, 0.25
# The chest, in shoulder widths in front of the line between the shoulders.
CHEST = 0.2
# How far (metres) behind its shoulder a wrist may go, and how much its depth may change from one frame to the next.
BEHIND, DEPTH_STEP = 0.05, 0.05
W_NOSE, W_LEFT_EAR, W_RIGHT_EAR, W_HIPS = 0, 3, 4, 13
W_ARMS = {"left": (7, 9, 11), "right": (8, 10, 12)}


def _average(values: list, reach: int) -> list:
    return [sum(values[max(0, i - reach) : i + reach + 1]) / len(values[max(0, i - reach) : i + reach + 1]) for i in range(len(values))]


def _calm(values: list, step: float) -> list:
    """The same values with no change between neighbours larger than `step`, then lightly averaged."""
    forwards = list(values)
    for i in range(1, len(values)):
        forwards[i] = max(forwards[i - 1] - step, min(forwards[i - 1] + step, values[i]))
    backwards = list(values)
    for i in range(len(values) - 2, -1, -1):
        backwards[i] = max(backwards[i + 1] - step, min(backwards[i + 1] + step, values[i]))
    return _average([(a + b) / 2 for a, b in zip(forwards, backwards)], 1)


def _ground_world(flat: list, world: dict, yaw: float) -> dict:
    """The 3D tracks with the arms rebuilt from the picture. Same shape as `world`.

    The 3D body model draws short arms that always reach forwards: a finger that touches
    the mouth floats a hand's length in front of it, and lower than it was. The picture
    tracks are precise, so every point takes its place across and down from them. Depth,
    the one thing a picture does not show, is worked out for each arm:

    - a bone seen shorter than it is leans towards or away from the camera by the rest
      of its length, and the 3D model says which of the two;
    - a hand seen over the head is touching it, as it is in nearly every sign made there;
    - no hand goes inside the head or the chest;
    - the elbow then sits where both of its bones keep their length.

    `flat` is the picture pose of the clip (frames of 13 points), `yaw` the signer's turn
    in degrees as it applies to these tracks.
    """
    cos, sin = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))

    def to_camera(p):
        return [p[0] * cos - p[2] * sin, p[1], p[0] * sin + p[2] * cos]

    def to_square(p):
        return [p[0] * cos + p[2] * sin, p[1], -p[0] * sin + p[2] * cos]

    camera = [[to_camera(p) for p in frame] for frame in world["pose"]]
    left, right = W_ARMS["left"][0], W_ARMS["right"][0]
    # Metres per picture unit, and the real shoulder width.
    seen = statistics.median(math.hypot(f[left][0] - f[right][0], f[left][1] - f[right][1]) for f in camera)
    width = statistics.median(math.dist(f[left], f[right]) for f in world["pose"])
    if seen < 0.05 or width < 0.05:
        return world
    upper, fore, chest = UPPER_ARM * width, FOREARM * width, CHEST * width

    frames = [
        [[picture[j][0] * seen, picture[j][1] * seen, model[j][2]] for j in range(len(picture))] + [list(p) for p in model[W_HIPS:]]
        for picture, model in zip(flat, camera)
    ]

    def lifted(frame, model, parent, child, bone):
        across = math.hypot(frame[child][0] - frame[parent][0], frame[child][1] - frame[parent][1])
        lean = max(-1.0, min(1.0, (model[child][2] - model[parent][2]) / LEAN_MARGIN))
        return frame[parent][2] + math.sqrt(max(0.0, bone * bone - across * across)) * lean

    for side, (shoulder, elbow, wrist) in W_ARMS.items():
        hand = [[to_camera(p) for p in points] for points in world[side]] if world.get(side) else None
        depths, limits, targets, contact = [], [], [], []
        for i, (frame, model) in enumerate(zip(frames, camera)):
            frame[elbow][2] = lifted(frame, model, shoulder, elbow, upper)
            depth = lifted(frame, model, elbow, wrist, fore)
            limit, target, touch = None, None, 0.0
            if hand:
                # The head, as an egg around the middle of the ears.
                ears = math.dist(frame[W_LEFT_EAR], frame[W_RIGHT_EAR])
                between = [(frame[W_LEFT_EAR][k] + frame[W_RIGHT_EAR][k]) / 2 for k in range(3)]
                # Its middle is ahead of the ears, towards the nose: this follows a head that is turned.
                centre = [between[k] + HEAD_AHEAD * (frame[W_NOSE][k] - between[k]) for k in range(3)]
                wide, tall = HEAD_WIDE * ears, HEAD_TALL * ears
                deep = max(0.05, math.dist(frame[W_NOSE], centre) - FACE_DEPTH)
                centre[1] = between[1] - HEAD_RAISED * ears
                for point in hand[i]:
                    x, y = frame[wrist][0] + point[0], frame[wrist][1] + point[1]
                    out = math.hypot((x - centre[0]) / wide, (y - centre[1]) / tall)
                    if out < 1:
                        # Seen over the head: it rests on it, and never goes in.
                        resting = centre[2] - deep * math.sqrt(1 - out * out) - point[2]
                        limit = resting if limit is None else min(limit, resting)
                        target = resting if target is None else min(target, resting)
                        touch = 1.0
                    elif (out - 1) * wide < CONTACT_BAND:
                        # Seen right beside the head: it is at the temple, the ear or the cheek.
                        resting = centre[2] - point[2]
                        target = resting if target is None else min(target, resting)
                        touch = max(touch, min(1.0, (CONTACT_BAND - (out - 1) * wide) / (CONTACT_BAND - CONTACT_SURE)))
                    # The chest, as a wall between the shoulders and the hips.
                    across, down, _ = to_square([x, y, 0.0])
                    if abs(across) < width / 2 and 0.03 < down < frame[W_HIPS][1]:
                        # In front of the wall: -(x sin + z cos) >= chest, with x and z in camera axes.
                        wall = (-chest - x * sin) / cos - point[2]
                        limit = wall if limit is None else min(limit, wall)
            targets.append(target)
            depths.append(depth)
            limits.append(limit)
            contact.append(touch)
        # Depth read from foreshortening is jumpy when a bone lies across the picture.
        depths = _average(depths, 2)
        depths = [d + (target - d) * touch if touch > 0 else d for d, target, touch in zip(depths, targets, contact)]
        # A wrist does not go behind the back, nor jump: the model changing its mind about a lean is not movement.
        depths = _calm([min(d, frames[i][shoulder][2] + BEHIND) for i, d in enumerate(depths)], DEPTH_STEP)
        hint = None
        elbows = []
        for frame, depth, limit in zip(frames, depths, limits):
            frame[wrist][2] = depth if limit is None else min(depth, limit)
            # The elbow goes where its two bones are closest to their length, near where it was.
            hint = frame[elbow][2] if hint is None else hint
            best, least = hint, math.inf
            for step in range(-50, 36):
                z = frame[shoulder][2] + step / 100
                point = [frame[elbow][0], frame[elbow][1], z]
                cost = (math.dist(frame[shoulder], point) - upper) ** 2 + (math.dist(point, frame[wrist]) - fore) ** 2 + 0.02 * (z - hint) ** 2
                if cost < least:
                    best, least = z, cost
            hint = best
            elbows.append(best)
        for frame, z in zip(frames, _average(elbows, 1)):
            frame[elbow][2] = z
    return {**world, "pose": [[to_square(p) for p in frame] for frame in frames]}


def _frames(values: list, points: int, size: int, scale: float) -> list:
    step = points * size
    return [[[v / scale for v in values[i + j * size : i + (j + 1) * size]] for j in range(points)] for i in range(0, len(values), step)]


def ground_clip(clip: dict) -> bool:
    """Rebuilds the arms of a clip's 3D block from its picture tracks, in place. False when there is nothing to do."""
    block = clip.get("world")
    if not block or block.get("arms") == "picture":
        return False
    scale = block["scale"]
    world = {
        "pose": _frames(block["pose"], len(WORLD_POSE), 3, scale),
        "left": _frames(block["left"], 21, 3, scale) if block.get("left") else None,
        "right": _frames(block["right"], 21, 3, scale) if block.get("right") else None,
    }
    flat = _frames(clip["pose"], len(CLIP_POSE), 2, clip["scale"])
    # Mirroring a signer turns them the other way.
    yaw = -block["yaw"] if clip.get("mirrored") else block["yaw"]
    block["pose"] = _flat(_ground_world(flat, world, yaw)["pose"])
    block["arms"] = "picture"
    return True


def build_clip(extracted: dict) -> dict:
    """extracted is the output of landmarks.extract or a recorded take."""
    frames = extracted["frames"]
    video = extracted.get("video") or {"width": 1280, "height": 720}
    width, height = video["width"], video["height"]
    posed = [f for f in frames if f["pose"]]
    if len(posed) < max(5, len(frames) // 2):
        raise UnusableClip("the body is not visible in most frames")

    centres_x, centres_y, widths = [], [], []
    for frame in posed:
        lx, ly = frame["pose"][LEFT_SHOULDER][0] * width, frame["pose"][LEFT_SHOULDER][1] * height
        rx, ry = frame["pose"][RIGHT_SHOULDER][0] * width, frame["pose"][RIGHT_SHOULDER][1] * height
        centres_x.append((lx + rx) / 2)
        centres_y.append((ly + ry) / 2)
        widths.append(math.hypot(lx - rx, ly - ry))
    cx, cy, unit = statistics.median(centres_x), statistics.median(centres_y), statistics.median(widths)
    if unit < 4:
        raise UnusableClip("the signer is too small in the frame")

    def body(points, depth: bool):
        if points is None:
            return None
        if depth:
            return [[(p[0] * width - cx) / unit, (p[1] * height - cy) / unit, p[2] * width / unit] for p in points]
        return [[(p[0] * width - cx) / unit, (p[1] * height - cy) / unit] for p in points]

    pose = _fill([body(f["pose"], depth=False) for f in frames], MAX_GAP_FRAMES)
    # Frames without a body cannot be placed: hold the nearest known body.
    last = next(p for p in pose if p is not None)
    for i, value in enumerate(pose):
        if value is None:
            pose[i] = last
        else:
            last = value

    detected = {side: [f[side] is not None for f in frames] for side in ("left", "right")}
    hands = {side: _fill([body(f[side], depth=True) for f in frames], MAX_GAP_FRAMES) for side in ("left", "right")}

    # How far each wrist is from where it rests, frame by frame.
    travel: dict[str, list[float]] = {}
    for side in ("left", "right"):
        positions = [p[WRIST[side]] for p in pose]
        rest = _rest_point(positions)
        travel[side] = [_distance(p, rest) for p in positions]
    reach = {side: max(travel[side]) for side in travel}

    def takes_part(side: str) -> bool:
        """The wrist goes far from rest and the hand is seen while it is there.

        An arm that moves without its hand showing is doing something else, such as
        reaching for the keyboard to stop the recording.
        """
        if reach[side] < ACTIVE_DISTANCE:
            return False
        away = [i for i in range(len(frames)) if travel[side][i] > SIGNING_REACH * reach[side]]
        return sum(detected[side][i] for i in away) >= max(2, 0.3 * len(away))

    active = {side: takes_part(side) for side in travel}
    if any(active.values()):

        def signing(i: int) -> bool:
            return any(active[side] and travel[side][i] > max(0.2, SIGNING_REACH * reach[side]) for side in travel)

    else:
        # The video shows a hand held up from start to end (a letter, usually): there is no rest to measure from.
        for side in travel:
            raised = statistics.median(p[WRIST[side]][1] for p in pose) < 1.0
            active[side] = raised and sum(detected[side]) >= max(3, len(frames) // 4)
        if not any(active.values()):
            raise UnusableClip("the hands never leave their resting place")

        def signing(i: int) -> bool:
            return any(active[side] and detected[side][i] for side in travel)

    moving = [i for i in range(len(frames)) if signing(i)]
    start = max(0, moving[0] - PAD_FRAMES)
    end = min(len(frames) - 1, moving[-1] + PAD_FRAMES)

    # A hand that is missing keeps its nearest known shape and stays attached to the arm.
    for side in ("left", "right"):
        if not active[side]:
            continue
        track, wrist = hands[side], WRIST[side]
        known = [i for i, value in enumerate(track) if value is not None]
        for i in range(len(track)):
            if track[i] is None:
                nearest = min(known, key=lambda k: abs(k - i))
                offset_x = track[nearest][0][0] - pose[nearest][wrist][0]
                offset_y = track[nearest][0][1] - pose[nearest][wrist][1]
                dx = pose[i][wrist][0] + offset_x - track[nearest][0][0]
                dy = pose[i][wrist][1] + offset_y - track[nearest][0][1]
                track[i] = [[p[0] + dx, p[1] + dy, p[2]] for p in track[nearest]]
        # The hand model places the wrist better than the body model: the arm follows it.
        for i in range(len(track)):
            pose[i] = [list(point) for point in pose[i]]
            pose[i][wrist] = [track[i][0][0], track[i][0][1]]

    # One-handed signs go on the right arm, so that the avatar does not change hands between clips.
    def path(side: str) -> float:
        points = [pose[i][WRIST[side]] for i in range(start, end + 1)]
        return sum(_distance(a, b) for a, b in zip(points, points[1:]))

    mirrored = active["left"] and (not active["right"] or path("left") > 1.5 * path("right") + 0.2)
    world = _world_tracks(frames, dict(active), bool(mirrored))
    if mirrored:
        pose = [[[-frame[j][0], frame[j][1]] for j in range(len(frame))] for frame in pose]
        for i, frame in enumerate(pose):
            swapped = list(frame)
            for a, b in MIRROR_PAIRS:
                if b < len(frame):
                    swapped[a], swapped[b] = frame[b], frame[a]
            pose[i] = swapped

        def flip(track):
            return [None if hand is None else [[-p[0], p[1], p[2]] for p in hand] for hand in track]

        hands = {"left": flip(hands["right"]), "right": flip(hands["left"])}
        active = {"left": active["right"], "right": active["left"]}
        detected = {"left": detected["right"], "right": detected["left"]}
        travel = {"left": travel["right"], "right": travel["left"]}
        reach = {"left": reach["right"], "right": reach["left"]}

    fps = float(extracted.get("fps") or CLIP_FPS)
    span = slice(start, end + 1)
    tracks = {"pose": _resample(_smooth([[frame[j] for j in CLIP_POSE] for frame in pose[span]]), fps, CLIP_FPS)}
    for side in ("left", "right"):
        tracks[side] = _resample(_smooth(hands[side][span]), fps, CLIP_FPS) if active[side] else None
    count = len(tracks["pose"])
    if count < 4:
        raise UnusableClip("the sign is too short")

    # The hold: where the main hand is furthest from rest. For a letter this is the handshape itself.
    main = "right" if active["right"] else "left"
    far = [i for i in range(start, end + 1) if travel[main][i] >= 0.85 * reach[main]] or [start, end]
    scale_index = CLIP_FPS / fps
    hold = [
        min(count - 1, max(0, int(round((far[0] - start) * scale_index)))),
        min(count - 1, max(0, int(round((far[-1] - start) * scale_index)))),
    ]
    # Judged on the middle of the hold: its two ends still carry the way in and the way out.
    quarter = (hold[1] - hold[0]) // 4
    held = tracks[main][hold[0] + quarter : hold[1] - quarter + 1]
    centre = [statistics.median(hand[0][0] for hand in held), statistics.median(hand[0][1] for hand in held)]
    wander = max(_distance(hand[0], centre) for hand in held)

    # The calmest stretch among the frames where the hand was seen and not filled in.
    seen_at = [detected[main][min(end, start + int(round(j / scale_index)))] for j in range(count)]
    tips = (4, 8, 12, 16, 20)
    steady, calmest = None, math.inf
    for first in range(0, max(1, count - STEADY_FRAMES + 1)):
        window = range(first, min(count, first + STEADY_FRAMES))
        if sum(seen_at[i] for i in window) < len(window) * 0.75:
            continue
        motion = sum(_distance(tracks[main][i][j], tracks[main][i + 1][j]) for i in list(window)[:-1] for j in tips)
        # Prefer the hold: outside it the hand is still on its way.
        if not hold[0] <= first <= hold[1]:
            motion += 1.0
        if motion < calmest:
            steady, calmest = [window[0], window[-1]], motion

    world_block = None
    if world is not None:
        cut = {key: _resample(_smooth(world[key][span]), fps, CLIP_FPS) if world[key] else None for key in ("pose", "left", "right")}
        if len(cut["pose"]) == count and all(cut[side] is None or len(cut[side]) == count for side in ("left", "right")):
            # Mirroring a signer turns them the other way.
            cut = _ground_world(tracks["pose"], cut, -world["yaw"] if mirrored else world["yaw"])
            world_block = {
                "v": 3,
                "scale": SCALE,
                "yaw": world["yaw"],
                "arms": "picture",
                "pose": _flat(cut["pose"]),
                "right": _flat(cut["right"]) if cut["right"] else None,
                "left": _flat(cut["left"]) if cut["left"] else None,
            }

    total = end - start + 1
    clip = {
        "v": 2,
        "fps": CLIP_FPS,
        "count": count,
        "durationMs": round((count - 1) * 1000 / CLIP_FPS),
        "scale": SCALE,
        "hands": "both" if active["left"] and active["right"] else "right",
        "mirrored": bool(mirrored),
        "hold": hold,
        "still": wander < STILL_DISTANCE,
        "steady": steady,
        "pose": _flat(tracks["pose"]),
        "right": _flat(tracks["right"]) if tracks["right"] else None,
        "left": _flat(tracks["left"]) if tracks["left"] else None,
        "quality": {
            # Share of frames in which each signing hand was really seen, not filled in.
            "right": round(sum(detected["right"][span]) / total, 2) if active["right"] else None,
            "left": round(sum(detected["left"][span]) / total, 2) if active["left"] else None,
            "sourceFps": fps,
            "sourceHeight": height,
        },
    }
    if world_block is not None and world_block["right"] is not None:
        clip["world"] = world_block
    return clip
