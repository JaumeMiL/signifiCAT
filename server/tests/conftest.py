"""Tests never call the AINA API or download the sign dictionary, even when server/.env has a key."""

import pytest


@pytest.fixture(autouse=True)
def _offline(monkeypatch: pytest.MonkeyPatch, tmp_path_factory: pytest.TempPathFactory) -> None:
    monkeypatch.setenv("PONT_OFFLINE", "1")
    monkeypatch.setenv("PONT_BUILD_LEXICON", "0")
    monkeypatch.setenv("PONT_LEXICON_FILE", str(tmp_path_factory.mktemp("lexicon") / "missing.json"))
