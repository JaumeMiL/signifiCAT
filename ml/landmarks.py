"""Turns a video of a signer into the same landmark frames the browser records.

Uses the same MediaPipe models as the web app (web/public/models), so clips
extracted here and takes recorded live are directly comparable.
"""

from __future__ import annotations

import math
from pathlib import Path

import cv2
import mediapipe as mp
from mediapipe.tasks import python as mp_tasks
from mediapipe.tasks.python import vision

REPO = Path(__file__).resolve().parents[1]
MODELS = REPO / "web" / "public" / "models"

POSE_COUNT = 25
LEFT_WRIST, RIGHT_WRIST = 15, 16
# Below this difference (in image widths) the body wrists do not tell the hands apart.
AMBIGUOUS = 0.05


def _distance(a, b) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _by_label(labels: list[str]) -> tuple[int | None, int | None] | None:
    if len(labels) == 1:
        if labels[0] == "Left":
            return 0, None
        if labels[0] == "Right":
            return None, 0
        return None
    if labels[0] == "Left" and labels[1] == "Right":
        return 0, 1
    if labels[0] == "Right" and labels[1] == "Left":
        return 1, 0
    return None


def assign_hands(wrists: list[tuple[float, float]], labels: list[str], pose_left, pose_right):
    """Same rule as web/src/capture/assign.ts. Returns (left index, right index)."""
    if not wrists:
        return None, None
    wrists, labels = wrists[:2], labels[:2]
    labelled = _by_label(labels)

    if pose_left is None or pose_right is None:
        if labelled:
            return labelled
        return (None, 0) if len(wrists) == 1 else (1, 0)

    if len(wrists) == 1:
        to_left, to_right = _distance(wrists[0], pose_left), _distance(wrists[0], pose_right)
        if abs(to_left - to_right) < AMBIGUOUS and labelled:
            return labelled
        return (0, None) if to_left <= to_right else (None, 0)

    straight = _distance(wrists[0], pose_left) + _distance(wrists[1], pose_right)
    crossed = _distance(wrists[1], pose_left) + _distance(wrists[0], pose_right)
    if abs(straight - crossed) < AMBIGUOUS and labelled:
        return labelled
    return (0, 1) if straight <= crossed else (1, 0)


def _round(value: float) -> float:
    return round(float(value), 4)


def extract(video_path: Path, min_height: int = 720) -> dict:
    """Runs body and hand tracking over a video and returns its frames.

    Small videos are enlarged first: the hand detector misses hands that are only
    a few pixels wide.
    """
    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        raise ValueError(f"cannot open {video_path}")
    fps = capture.get(cv2.CAP_PROP_FPS) or 25.0
    if not 1 <= fps <= 120:
        fps = 25.0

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

    frames: list[dict] = []
    width = height = 0
    with vision.PoseLandmarker.create_from_options(pose_options) as pose_model, vision.HandLandmarker.create_from_options(
        hand_options
    ) as hand_model:
        index = 0
        while True:
            ok, image = capture.read()
            if not ok:
                break
            height, width = image.shape[:2]
            if height < min_height:
                factor = min_height / height
                image = cv2.resize(image, None, fx=factor, fy=factor, interpolation=cv2.INTER_CUBIC)
            rgb = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
            timestamp = int(round(index * 1000 / fps))
            pose = pose_model.detect_for_video(rgb, timestamp)
            hands = hand_model.detect_for_video(rgb, timestamp)

            pose_image = pose.pose_landmarks[0] if pose.pose_landmarks else None
            pose_world = pose.pose_world_landmarks[0] if pose.pose_world_landmarks else None
            wrists = [(hand[0].x, hand[0].y) for hand in hands.hand_landmarks]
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
                source = hands.hand_world_landmarks[i] if world else hands.hand_landmarks[i]
                return [[_round(p.x), _round(p.y), _round(p.z)] for p in source]

            frames.append(
                {
                    "t": round(index * 1000 / fps, 1),
                    "pose": [[_round(p.x), _round(p.y), _round(p.z), _round(p.visibility or 0)] for p in pose_image[:POSE_COUNT]]
                    if pose_image
                    else None,
                    "poseWorld": [[_round(p.x), _round(p.y), _round(p.z)] for p in pose_world[:POSE_COUNT]] if pose_world else None,
                    "left": hand(left),
                    "leftWorld": hand(left, world=True),
                    "right": hand(right),
                    "rightWorld": hand(right, world=True),
                }
            )
            index += 1
    capture.release()

    total = max(1, len(frames))
    return {
        "fps": round(fps, 1),
        "video": {"width": width, "height": height},
        "frames": frames,
        "quality": {
            "frames": len(frames),
            "pose": round(sum(1 for f in frames if f["pose"]) / total, 3),
            "anyHand": round(sum(1 for f in frames if f["left"] or f["right"]) / total, 3),
            "left": round(sum(1 for f in frames if f["left"]) / total, 3),
            "right": round(sum(1 for f in frames if f["right"]) / total, 3),
        },
    }
