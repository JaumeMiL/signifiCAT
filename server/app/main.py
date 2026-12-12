"""signifiCAT local server.

Each lane owns one router module, so parallel work does not meet in this file:
    takes_api, recognition_api  lane A (recognition)
    clips_api                   lane B (avatar)
    language_api                lane C (language and conversation)
"""

from __future__ import annotations

import os
from pathlib import Path

from fastapi import FastAPI

from . import clips_api, language_api, recognition_api, takes_api
from .storage import TakeStore

REPO_ROOT = Path(__file__).resolve().parents[2]


def create_app(
    data_dir: Path | None = None,
    allow_mock: bool | None = None,
    assets_dir: Path | None = None,
) -> FastAPI:
    """data_dir holds local recordings (not in git); assets_dir holds what the demo ships (in git)."""
    if data_dir is None:
        data_dir = Path(os.environ.get("PONT_DATA_DIR", REPO_ROOT / "data"))
    if assets_dir is None:
        assets_dir = Path(os.environ.get("PONT_ASSETS_DIR", REPO_ROOT / "assets"))
    if allow_mock is None:
        allow_mock = os.environ.get("PONT_ALLOW_MOCK") == "1"

    app = FastAPI(title="signifiCAT")

    @app.get("/api/health")
    def health() -> dict:
        return {"ok": True, "allowMock": allow_mock}

    app.include_router(takes_api.router(TakeStore(data_dir), allow_mock))
    app.include_router(recognition_api.router(assets_dir / "model"))
    app.include_router(clips_api.router(assets_dir / "clips", data_dir / "clips"))
    app.include_router(language_api.router(clips_dir=assets_dir / "clips"))
    return app


app = create_app()
