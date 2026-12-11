"""Sign recognition: landmark frames in, gloss out. Lane A (recognition).

Contract (see docs/PARALLEL.md):

    POST /api/classify
    { "frames": [Frame, ...], "video": {"width": int, "height": int} | null }
    -> { "gloss": "MAL" | null, "confidence": 0.93,
         "alternatives": [{"gloss": "PANXA", "confidence": 0.04}] }

`gloss` is null when the movement is not a known sign.
"""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .takes_api import FrameIn, VideoInfo


class ClassifyIn(BaseModel):
    frames: list[FrameIn] = Field(min_length=5, max_length=3000)
    video: VideoInfo | None = None


def router(model_dir: Path) -> APIRouter:
    api = APIRouter(prefix="/api", tags=["recognition"])

    @api.post("/classify")
    def classify(_request: ClassifyIn) -> dict:
        # Placeholder until lane A trains a model into model_dir.
        raise HTTPException(status_code=503, detail=f"no trained model in {model_dir.name}/")

    return api
