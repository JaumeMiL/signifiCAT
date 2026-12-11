"""The 3D block of a clip: arms rebuilt from the picture tracks."""

import math
import sys
from pathlib import Path

ML = Path(__file__).resolve().parents[2] / "ml"
sys.path.insert(0, str(ML))

import clips  # noqa: E402

WIDTH = 0.34
FRAMES = 12
NOSE, LEFT_EAR, RIGHT_EAR, RIGHT_SHOULDER, RIGHT_ELBOW, RIGHT_WRIST = 0, 3, 4, 8, 10, 12


def picture(elbow: tuple[float, float], wrist: tuple[float, float]) -> list:
    """One frame of the picture pose, in shoulder widths: a signer facing the camera."""
    frame = [[0.0, -0.6], [0.1, -0.68], [-0.1, -0.68], [0.2, -0.65], [-0.2, -0.65], [0.06, -0.52], [-0.06, -0.52]]
    frame += [[0.5, 0.0], [-0.5, 0.0], [0.6, 0.85], list(elbow), [0.62, 1.6], list(wrist)]
    return frame


def model(frame: list) -> list:
    """What the 3D model says for that frame: right places for head and shoulders, and a short right arm that reaches forwards."""
    points = [[x * WIDTH, y * WIDTH, 0.0] for x, y in frame]
    points[NOSE][2] = -0.12
    for ear in (LEFT_EAR, RIGHT_EAR):
        points[ear][2] = -0.02
    points[RIGHT_ELBOW] = [-0.2, 0.2, -0.1]
    points[RIGHT_WRIST] = [-0.1, 0.05, -0.35]
    return points + [[0.1, 0.5, 0.0], [-0.1, 0.5, 0.0]]


def hand(tip: tuple[float, float, float]) -> list:
    """A hand as a straight line from the wrist to `tip`, in metres from the wrist."""
    return [[tip[k] * j / 20 for k in range(3)] for j in range(21)]


def ground(elbow, wrist, tip=(0.0, -0.08, 0.0)) -> list:
    flat = [picture(elbow, wrist) for _ in range(FRAMES)]
    world = {"pose": [model(frame) for frame in flat], "right": [hand(tip) for _ in range(FRAMES)], "left": None}
    return clips._ground_world(flat, world, 0.0)["pose"]


def test_points_sit_where_the_picture_shows_them() -> None:
    pose = ground(elbow=(-0.6, 0.7), wrist=(-0.3, 0.3))
    for frame in pose:
        assert math.isclose(frame[RIGHT_WRIST][0], -0.3 * WIDTH, abs_tol=1e-6)
        assert math.isclose(frame[RIGHT_WRIST][1], 0.3 * WIDTH, abs_tol=1e-6)
        assert math.isclose(frame[RIGHT_ELBOW][1], 0.7 * WIDTH, abs_tol=1e-6)


def test_bones_keep_their_length() -> None:
    pose = ground(elbow=(-0.6, 0.7), wrist=(-0.3, 0.3))
    for frame in pose:
        assert math.isclose(math.dist(frame[RIGHT_SHOULDER], frame[RIGHT_ELBOW]), clips.UPPER_ARM * WIDTH, abs_tol=0.02)
        assert math.isclose(math.dist(frame[RIGHT_ELBOW], frame[RIGHT_WRIST]), clips.FOREARM * WIDTH, abs_tol=0.02)
        # The model said the hand is in front of the elbow, and the elbow in front of the shoulder.
        assert frame[RIGHT_WRIST][2] < frame[RIGHT_ELBOW][2] < frame[RIGHT_SHOULDER][2]


def test_a_hand_seen_over_the_face_touches_it() -> None:
    # The fingertip is seen on the nose; the model had the wrist 35 cm in front of the body.
    tip = (0.05 * WIDTH, -0.15 * WIDTH, 0.0)
    pose = ground(elbow=(-0.55, 0.5), wrist=(-0.05, -0.45), tip=tip)
    for frame in pose:
        fingertip = [frame[RIGHT_WRIST][k] + tip[k] for k in range(3)]
        assert math.dist(fingertip, frame[NOSE]) < 0.05
        # On the face, not inside the head: the face curves back a little away from the nose.
        assert fingertip[2] <= frame[NOSE][2] + 0.03


def test_a_hand_in_front_of_the_chest_stays_out_of_it() -> None:
    # Seen over the chest with the forearm pointing at the camera: the model's lean is trusted, the chest is a wall.
    pose = ground(elbow=(-0.3, 0.45), wrist=(-0.28, 0.4), tip=(0.0, 0.0, 0.08))
    for frame in pose:
        assert frame[RIGHT_WRIST][2] + 0.08 <= -clips.CHEST * WIDTH + 1e-6


def test_depth_does_not_jump_between_frames() -> None:
    flat = [picture((-0.6, 0.7), (-0.3, 0.3)) for _ in range(FRAMES)]
    world = {"pose": [model(frame) for frame in flat], "right": [hand((0.0, -0.08, 0.0)) for _ in range(FRAMES)], "left": None}
    # Halfway through, the model changes its mind about which way the forearm leans.
    for frame in world["pose"][FRAMES // 2 :]:
        frame[RIGHT_WRIST][2] = frame[RIGHT_ELBOW][2] + 0.3
    pose = clips._ground_world(flat, world, 0.0)["pose"]
    steps = [abs(b[RIGHT_WRIST][2] - a[RIGHT_WRIST][2]) for a, b in zip(pose, pose[1:])]
    assert max(steps) <= clips.DEPTH_STEP + 1e-6


def test_a_clip_file_is_rebuilt_once() -> None:
    flat = [picture((-0.6, 0.7), (-0.3, 0.3)) for _ in range(FRAMES)]
    clip = {
        "count": FRAMES,
        "scale": 1000,
        "mirrored": False,
        "pose": clips._flat(flat),
        "world": {"v": 3, "scale": 1000, "yaw": 0.0, "pose": clips._flat([model(f) for f in flat]),
                  "right": clips._flat([hand((0.0, -0.08, 0.0)) for _ in range(FRAMES)]), "left": None},
    }
    before = list(clip["world"]["pose"])
    hands = list(clip["world"]["right"])
    assert clips.ground_clip(clip) is True
    assert clip["world"]["arms"] == "picture"
    assert len(clip["world"]["pose"]) == len(before) and clip["world"]["pose"] != before
    assert clip["world"]["right"] == hands and clip["world"]["left"] is None
    after = list(clip["world"]["pose"])
    assert clips.ground_clip(clip) is False
    assert clip["world"]["pose"] == after
    assert clips.ground_clip({"count": 1, "pose": [], "world": None}) is False
