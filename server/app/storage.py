"""File-based storage for recorded takes.

Layout: <root>/takes/<set>/<gloss>/<signer>/<session>/<take_id>.json

Metadata lives in the path, so listing and counting never open a file.
Deleting moves the file to <root>/trash/ with the same layout.
"""

from __future__ import annotations

import json
import re
import secrets
import time
from dataclasses import asdict, dataclass
from pathlib import Path

_SLUG = re.compile(r"^[A-Za-z0-9_-]{1,40}$")


class InvalidKey(ValueError):
    """A path component contains characters that are not allowed."""


class TakeNotFound(LookupError):
    pass


@dataclass(frozen=True)
class TakeKey:
    set: str
    gloss: str
    signer: str
    session: str
    id: str

    def __post_init__(self) -> None:
        for value in (self.set, self.gloss, self.signer, self.session, self.id):
            if not _SLUG.fullmatch(value):
                raise InvalidKey(value)

    def relative(self) -> Path:
        return Path(self.set, self.gloss, self.signer, self.session, f"{self.id}.json")

    def as_dict(self) -> dict[str, str]:
        return asdict(self)


def new_take_id() -> str:
    return f"{int(time.time() * 1000)}-{secrets.token_hex(3)}"


class TakeStore:
    def __init__(self, root: Path) -> None:
        self.takes_dir = root / "takes"
        self.trash_dir = root / "trash"

    def save(self, set: str, gloss: str, signer: str, session: str, payload: dict) -> TakeKey:
        key = TakeKey(set=set, gloss=gloss, signer=signer, session=session, id=new_take_id())
        path = self.takes_dir / key.relative()
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
        tmp.replace(path)
        return key

    def load(self, key: TakeKey) -> dict:
        path = self.takes_dir / key.relative()
        if not path.is_file():
            raise TakeNotFound(key.id)
        return json.loads(path.read_text(encoding="utf-8"))

    def delete(self, key: TakeKey) -> None:
        path = self.takes_dir / key.relative()
        if not path.is_file():
            raise TakeNotFound(key.id)
        target = self.trash_dir / key.relative()
        target.parent.mkdir(parents=True, exist_ok=True)
        path.replace(target)

    def list(
        self,
        set: str | None = None,
        gloss: str | None = None,
        signer: str | None = None,
    ) -> list[TakeKey]:
        keys: list[TakeKey] = []
        if not self.takes_dir.is_dir():
            return keys
        for path in self.takes_dir.glob("*/*/*/*/*.json"):
            parts = path.relative_to(self.takes_dir).parts
            try:
                key = TakeKey(parts[0], parts[1], parts[2], parts[3], path.stem)
            except InvalidKey:
                continue
            if set is not None and key.set != set:
                continue
            if gloss is not None and key.gloss != gloss:
                continue
            if signer is not None and key.signer != signer:
                continue
            keys.append(key)
        keys.sort(key=lambda k: k.id)
        return keys

    def summary(self) -> list[dict]:
        counts: dict[tuple[str, str, str, str], int] = {}
        for key in self.list():
            group = (key.set, key.gloss, key.signer, key.session)
            counts[group] = counts.get(group, 0) + 1
        return [
            {"set": s, "gloss": g, "signer": p, "session": t, "count": n}
            for (s, g, p, t), n in sorted(counts.items())
        ]
