"""Client for the AINA Hack API (OpenAI-compatible). Lane C.

Three calls, one per Aina Kit component used by signifiCAT:

    chat(model, messages, ...)   ALIA-40B: glosses <-> Catalan
    transcribe(audio, ...)       Whisper Large v3 ca: nurse's voice -> text
    speech(text, voice)          Matxa TTS: patient's sentence -> voice

Only the standard library, so the server needs no new dependency. The key is
read from server/.env (or the environment) and never reaches the browser.

    AINA_API_KEY=sk-...
    AINA_BASE_URL=https://hackathon-api.applied-intelligence.bsc.es/v1   (optional)
    AINA_TTS_VOICE=2                                                    (optional, "0" to "7")
    PONT_OFFLINE=1     no network at all: the demo answers from the fallbacks
"""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections import OrderedDict
from pathlib import Path

DEFAULT_BASE_URL = "https://hackathon-api.applied-intelligence.bsc.es/v1"
SERVER_DIR = Path(__file__).resolve().parents[1]


class AinaError(RuntimeError):
    """The API could not answer: no key, network, timeout or an error status."""


def load_env(path: Path = SERVER_DIR / ".env") -> None:
    """Reads KEY=value lines into os.environ without overriding what is already set."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


class _Cache:
    """Small thread-safe LRU. The demo repeats the same sentences, so this keeps them instant."""

    def __init__(self, size: int = 256) -> None:
        self._items: OrderedDict[str, object] = OrderedDict()
        self._size = size
        self._lock = threading.Lock()

    def get(self, key: str):
        with self._lock:
            if key not in self._items:
                return None
            self._items.move_to_end(key)
            return self._items[key]

    def put(self, key: str, value: object) -> None:
        with self._lock:
            self._items[key] = value
            self._items.move_to_end(key)
            while len(self._items) > self._size:
                self._items.popitem(last=False)


class AinaClient:
    def __init__(
        self,
        api_key: str | None = None,
        base_url: str | None = None,
        offline: bool | None = None,
        timeout: float = 20.0,
    ) -> None:
        self.api_key = api_key if api_key is not None else os.environ.get("AINA_API_KEY", "")
        self.base_url = (base_url or os.environ.get("AINA_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
        self.offline = offline if offline is not None else os.environ.get("PONT_OFFLINE") == "1"
        self.timeout = timeout
        self.voice = os.environ.get("AINA_TTS_VOICE", "2")
        self._cache = _Cache()
        # Last call per kind, shown by GET /api/language/status (latency for the jury).
        self.last: dict[str, dict] = {}

    @property
    def available(self) -> bool:
        return bool(self.api_key) and not self.offline

    # --- HTTP ------------------------------------------------------------------
    def _request(self, path: str, body: bytes, content_type: str, timeout: float | None) -> tuple[bytes, str]:
        if not self.available:
            raise AinaError("offline or no AINA_API_KEY")
        request = urllib.request.Request(
            self.base_url + path,
            data=body,
            method="POST",
            headers={"Authorization": f"Bearer {self.api_key}", "Content-Type": content_type},
        )
        # The whole team shares 60 requests per minute and 20 at a time: on 429, wait once and retry.
        for attempt in range(2):
            try:
                with urllib.request.urlopen(request, timeout=timeout or self.timeout) as response:
                    return response.read(), response.headers.get("Content-Type", "")
            except urllib.error.HTTPError as error:
                if error.code == 429 and attempt == 0:
                    time.sleep(2.0)
                    continue
                detail = error.read()[:300].decode("utf-8", "replace")
                raise AinaError(f"{path}: HTTP {error.code} {detail}") from error
            except (urllib.error.URLError, TimeoutError, OSError) as error:
                raise AinaError(f"{path}: {error}") from error
        raise AinaError(f"{path}: rate limited")

    def _timed(self, kind: str, model: str, call):
        start = time.perf_counter()
        try:
            result = call()
        except AinaError as error:
            self.last[kind] = {"model": model, "ok": False, "ms": round((time.perf_counter() - start) * 1000), "error": str(error)[:200]}
            raise
        self.last[kind] = {"model": model, "ok": True, "ms": round((time.perf_counter() - start) * 1000)}
        return result

    # --- Calls -----------------------------------------------------------------
    def chat(
        self,
        model: str,
        messages: list[dict],
        *,
        temperature: float = 0.1,
        max_tokens: int = 400,
        thinking: bool = False,
        timeout: float | None = None,
    ) -> str:
        payload = {"model": model, "messages": messages, "temperature": temperature, "max_tokens": max_tokens}
        if not thinking:
            payload["chat_template_kwargs"] = {"enable_thinking": False}
        key = "chat:" + json.dumps(payload, ensure_ascii=False, sort_keys=True)
        cached = self.get_cached(key)
        if cached is not None:
            return cached

        def call() -> str:
            raw, _ = self._request("/chat/completions", json.dumps(payload).encode("utf-8"), "application/json", timeout)
            try:
                content = json.loads(raw)["choices"][0]["message"]["content"] or ""
            except (KeyError, IndexError, ValueError) as error:
                raise AinaError(f"unexpected chat answer: {raw[:200]!r}") from error
            return content.strip()

        content = self._timed("chat", model, call)
        self._cache.put(key, content)
        return content

    def decide(self, state: str | dict, questions: dict, timeout: float | None = None) -> dict:
        """CatDecide-1: typed questions about a state, with calibrated confidence."""
        body = {"state": state, "questions": questions}
        payload = {"model": "catdecide-1", "messages": [{"role": "user", "content": json.dumps(body, ensure_ascii=False)}]}

        def call() -> dict:
            raw, _ = self._request("/chat/completions", json.dumps(payload).encode("utf-8"), "application/json", timeout)
            try:
                answer = json.loads(json.loads(raw)["choices"][0]["message"]["content"])
            except (KeyError, IndexError, ValueError) as error:
                raise AinaError(f"unexpected catdecide answer: {raw[:200]!r}") from error
            if "error" in answer:
                raise AinaError(str(answer["error"]))
            return answer["answers"]

        return self._timed("decide", "catdecide-1", call)

    def transcribe(self, audio: bytes, filename: str = "audio.webm", content_type: str = "audio/webm") -> str:
        """Whisper Large v3 in Catalan. Short clips only (push to talk)."""
        boundary = uuid.uuid4().hex
        parts = []
        for name, value in (("model", "whisper-large-v3-ca"), ("language", "ca")):
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}\r\n\r\n".encode()
        )
        parts.append(audio)
        parts.append(f"\r\n--{boundary}--\r\n".encode())

        def call() -> str:
            raw, _ = self._request("/audio/transcriptions", b"".join(parts), f"multipart/form-data; boundary={boundary}", 60)
            try:
                return (json.loads(raw).get("text") or "").strip()
            except ValueError as error:
                raise AinaError(f"unexpected transcription: {raw[:200]!r}") from error

        return self._timed("stt", "whisper-large-v3-ca", call)

    def speech(self, text: str, voice: str | None = None, response_format: str = "mp3") -> bytes:
        """Matxa TTS in Catalan. Returns the audio bytes."""
        payload = {"model": "matxa-tts-ca", "input": text, "voice": voice or self.voice, "response_format": response_format}
        key = "tts:" + json.dumps(payload, ensure_ascii=False, sort_keys=True)
        cached = self.get_cached(key)
        if cached is not None:
            return cached

        def call() -> bytes:
            raw, content_type = self._request("/audio/speech", json.dumps(payload).encode("utf-8"), "application/json", 60)
            if content_type.startswith("application/json"):
                raise AinaError(f"speech returned JSON: {raw[:200]!r}")
            return raw

        audio = self._timed("tts", "matxa-tts-ca", call)
        self._cache.put(key, audio)
        return audio

    def get_cached(self, key: str):
        return self._cache.get(key)
