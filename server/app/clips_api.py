"""Avatar clips: one landmark animation per sign. Lane B (avatar)."""

from __future__ import annotations

import json
import re
from pathlib import Path

from fastapi import APIRouter, HTTPException

_SLUG = re.compile(r"^[A-Za-z0-9_-]{1,60}$")


def router(clips_dir: Path, local_dir: Path | None = None) -> APIRouter:
    """clips_dir is in git. local_dir holds clips from sources that cannot be redistributed."""
    api = APIRouter(prefix="/api/clips", tags=["clips"])
    roots = [clips_dir] + ([local_dir] if local_dir else [])

    @api.get("")
    def list_clips() -> dict:
        # The local index, when there is one, also lists the clips that are not in git.
        for root in reversed(roots):
            index = root / "index.json"
            if index.is_file():
                return json.loads(index.read_text(encoding="utf-8"))
        return {"clips": [], "lookup": {}, "letters": {}}

    @api.get("/{source}/{clip_id}")
    def get_clip(source: str, clip_id: str) -> dict:
        if not _SLUG.fullmatch(source) or not _SLUG.fullmatch(clip_id):
            raise HTTPException(status_code=422, detail="invalid identifier")
        for root in roots:
            path = root / source / f"{clip_id}.json"
            if path.is_file():
                return json.loads(path.read_text(encoding="utf-8"))
        raise HTTPException(status_code=404, detail="clip not found")

    return api
