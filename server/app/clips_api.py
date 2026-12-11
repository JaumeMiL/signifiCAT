"""Avatar clips: one landmark animation per sign. Lane B (avatar)."""

from __future__ import annotations

import json
import re
from pathlib import Path

from fastapi import APIRouter, HTTPException

_SLUG = re.compile(r"^[A-Za-z0-9_-]{1,60}$")


def router(clips_dir: Path) -> APIRouter:
    api = APIRouter(prefix="/api/clips", tags=["clips"])

    @api.get("")
    def list_clips() -> dict:
        index = clips_dir / "index.json"
        if not index.is_file():
            return {"clips": [], "letters": {}}
        return json.loads(index.read_text(encoding="utf-8"))

    @api.get("/{source}/{clip_id}")
    def get_clip(source: str, clip_id: str) -> dict:
        if not _SLUG.fullmatch(source) or not _SLUG.fullmatch(clip_id):
            raise HTTPException(status_code=422, detail="invalid identifier")
        path = clips_dir / source / f"{clip_id}.json"
        if not path.is_file():
            raise HTTPException(status_code=404, detail="clip not found")
        return json.loads(path.read_text(encoding="utf-8"))

    return api
