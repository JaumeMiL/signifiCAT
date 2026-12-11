"""Sign recognition: landmark frames in, gloss out. Lane A (recognition).

Contract (see docs/PARALLEL.md):

    POST /api/classify
    { "frames": [Frame, ...], "video": {"width": int, "height": int} | null }
    -> { "gloss": "MAL" | null, "confidence": 0.93,
         "alternatives": [{"gloss": "PANXA", "confidence": 0.04}],
         "top": "MAL", "threshold": 0.6 }

`gloss` is null when the movement is not a known sign, or when the model is not sure enough.
`top` is the best guess anyway ("_REBUIG" for "not a sign"); `confidence` is its probability.

The model is trained by ml/train.py into model_dir (model.npz + model.json). It is reloaded
whenever those files change, so retraining in the room needs no server restart.
"""

from __future__ import annotations

import sys
import threading
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .takes_api import FrameIn, VideoInfo

ML_DIR = Path(__file__).resolve().parents[2] / "ml"
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from model import SignClassifier, load_model  # noqa: E402


class ClassifyIn(BaseModel):
    frames: list[FrameIn] = Field(min_length=5, max_length=3000)
    video: VideoInfo | None = None


class _ModelCache:
    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.model: SignClassifier | None = None
        self.stamp: tuple[float, float] | None = None
        self.lock = threading.Lock()

    def get(self) -> SignClassifier | None:
        try:
            stamp = ((self.folder / "model.npz").stat().st_mtime, (self.folder / "model.json").stat().st_mtime)
        except FileNotFoundError:
            return None
        with self.lock:
            if stamp != self.stamp:
                self.model = load_model(self.folder)
                self.stamp = stamp
            return self.model


def router(model_dir: Path) -> APIRouter:
    api = APIRouter(prefix="/api", tags=["recognition"])
    cache = _ModelCache(model_dir)

    @api.post("/classify")
    def classify(request: ClassifyIn) -> dict:
        try:
            model = cache.get()
        except ValueError as exc:  # features changed since the model was trained
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        if model is None:
            raise HTTPException(status_code=503, detail=f"no trained model in {model_dir.name}/")
        frames = [frame.model_dump() for frame in request.frames]
        video = request.video.model_dump() if request.video else None
        return model.classify(frames, video)

    @api.get("/model")
    def model_info() -> dict:
        model = cache.get()
        if model is None:
            return {"trained": False}
        return {"trained": True, "classes": model.classes, "threshold": model.threshold, **model.meta}

    return api
