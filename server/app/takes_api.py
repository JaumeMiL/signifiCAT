"""Recorded takes: save, list, load, delete. Lane A (recognition)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .storage import InvalidKey, TakeKey, TakeNotFound, TakeStore

Landmarks = list[list[float]] | None


class FrameIn(BaseModel):
    t: float
    pose: Landmarks = None
    poseWorld: Landmarks = None
    left: Landmarks = None
    leftWorld: Landmarks = None
    right: Landmarks = None
    rightWorld: Landmarks = None


class VideoInfo(BaseModel):
    width: int
    height: int


class TakeIn(BaseModel):
    version: Literal[1] = 1
    set: str
    gloss: str
    signer: str
    session: str
    source: Literal["camera", "mock"] = "camera"
    cueMs: float = Field(ge=0)
    fps: float = Field(gt=0)
    video: VideoInfo | None = None
    frames: list[FrameIn] = Field(min_length=5, max_length=3000)


def router(store: TakeStore, allow_mock: bool) -> APIRouter:
    api = APIRouter(prefix="/api/takes", tags=["takes"])

    def key_from(set: str, gloss: str, signer: str, session: str, take_id: str) -> TakeKey:
        try:
            return TakeKey(set=set, gloss=gloss, signer=signer, session=session, id=take_id)
        except InvalidKey as exc:
            raise HTTPException(status_code=422, detail=f"invalid identifier: {exc}") from exc

    @api.post("", status_code=201)
    def save_take(take: TakeIn) -> dict:
        # Synthetic takes must never end up in the training data.
        if take.source == "mock" and not allow_mock:
            raise HTTPException(status_code=409, detail="mock takes are disabled on this server")
        payload = take.model_dump(exclude_none=False)
        payload["createdAt"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        try:
            key = store.save(take.set, take.gloss, take.signer, take.session, payload)
        except InvalidKey as exc:
            raise HTTPException(status_code=422, detail=f"invalid identifier: {exc}") from exc
        return key.as_dict()

    @api.get("")
    def list_takes(set: str | None = None, gloss: str | None = None, signer: str | None = None) -> list[dict]:
        return [key.as_dict() for key in store.list(set=set, gloss=gloss, signer=signer)]

    @api.get("/summary")
    def takes_summary() -> list[dict]:
        return store.summary()

    @api.get("/{set}/{gloss}/{signer}/{session}/{take_id}")
    def get_take(set: str, gloss: str, signer: str, session: str, take_id: str) -> dict:
        try:
            return store.load(key_from(set, gloss, signer, session, take_id))
        except TakeNotFound as exc:
            raise HTTPException(status_code=404, detail="take not found") from exc

    @api.delete("/{set}/{gloss}/{signer}/{session}/{take_id}", status_code=204)
    def delete_take(set: str, gloss: str, signer: str, session: str, take_id: str) -> None:
        try:
            store.delete(key_from(set, gloss, signer, session, take_id))
        except TakeNotFound as exc:
            raise HTTPException(status_code=404, detail="take not found") from exc

    return api
