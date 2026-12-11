"""Tests never call the AINA API, even when server/.env has a key."""

import pytest


@pytest.fixture(autouse=True)
def _offline(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PONT_OFFLINE", "1")
