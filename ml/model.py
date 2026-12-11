"""Sign classifier: standardised features -> softmax regression. Lane A (recognition).

Pure numpy, trains in seconds on a few thousand takes, so it can be retrained in the
presentation room. Saved as assets/model/model.npz plus a readable model.json.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from features import FEATURE_VERSION, extract

REJECT = "_REBUIG"
DEFAULT_THRESHOLD = 0.6


@dataclass
class SignClassifier:
    classes: list[str]
    mean: np.ndarray
    scale: np.ndarray
    weights: np.ndarray  # (D, K)
    bias: np.ndarray  # (K,)
    threshold: float = DEFAULT_THRESHOLD
    meta: dict = field(default_factory=dict)

    @classmethod
    def fit(
        cls,
        x: np.ndarray,
        y: list[str],
        l2: float = 1e-2,
        epochs: int = 400,
        lr: float = 0.05,
        seed: int = 0,
    ) -> "SignClassifier":
        classes = sorted(set(y))
        index = {c: i for i, c in enumerate(classes)}
        target = np.array([index[c] for c in y])
        mean = x.mean(axis=0)
        scale = x.std(axis=0)
        scale[scale < 1e-6] = 1.0
        z = (x - mean) / scale
        n, d = z.shape
        k = len(classes)
        onehot = np.eye(k)[target]
        # Classes with few takes weigh as much as the rest.
        counts = onehot.sum(axis=0)
        sample_w = (n / (k * counts))[target][:, None]

        rng = np.random.default_rng(seed)
        w = rng.normal(0, 0.01, (d, k))
        b = np.zeros(k)
        mw, vw, mb, vb = np.zeros_like(w), np.zeros_like(w), np.zeros_like(b), np.zeros_like(b)
        beta1, beta2, eps = 0.9, 0.999, 1e-8
        for step in range(1, epochs + 1):
            p = _softmax(z @ w + b)
            grad = (p - onehot) * sample_w / n
            gw = z.T @ grad + l2 * w
            gb = grad.sum(axis=0)
            mw = beta1 * mw + (1 - beta1) * gw
            vw = beta2 * vw + (1 - beta2) * gw**2
            mb = beta1 * mb + (1 - beta1) * gb
            vb = beta2 * vb + (1 - beta2) * gb**2
            corr1, corr2 = 1 - beta1**step, 1 - beta2**step
            w -= lr * (mw / corr1) / (np.sqrt(vw / corr2) + eps)
            b -= lr * (mb / corr1) / (np.sqrt(vb / corr2) + eps)
        return cls(classes=classes, mean=mean, scale=scale, weights=w, bias=b)

    def proba(self, x: np.ndarray) -> np.ndarray:
        x = np.atleast_2d(x)
        return _softmax(((x - self.mean) / self.scale) @ self.weights + self.bias)

    def predict(self, x: np.ndarray) -> list[str]:
        return [self.classes[i] for i in self.proba(x).argmax(axis=1)]

    def classify(self, frames: list[dict], video: dict | None = None, alternatives: int = 3) -> dict:
        """The /api/classify answer. gloss is None for a rejected or unsure movement."""
        p = self.proba(extract(frames, video))[0]
        order = np.argsort(-p)
        best = self.classes[order[0]]
        confidence = float(p[order[0]])
        gloss = best if best != REJECT and confidence >= self.threshold else None
        labels = self.meta.get("labels", {})
        return {
            "gloss": gloss,
            # How to write the sign (BÉ for the id BE), when the training takes said so.
            "label": labels.get(best, best),
            "confidence": round(confidence, 3),
            # Best guess even when unsure, so the conversation can ask "is this what you meant?".
            "top": best,
            "threshold": self.threshold,
            "alternatives": [
                {"gloss": self.classes[i], "label": labels.get(self.classes[i], self.classes[i]),
                 "confidence": round(float(p[i]), 3)}
                for i in order[1 : alternatives + 1]
                if self.classes[i] != REJECT
            ],
        }

    def save(self, folder: Path) -> None:
        folder.mkdir(parents=True, exist_ok=True)
        tmp = folder / "model.tmp.npz"
        np.savez_compressed(tmp, mean=self.mean, scale=self.scale, weights=self.weights, bias=self.bias)
        meta = {
            "featureVersion": FEATURE_VERSION,
            "classes": self.classes,
            "threshold": self.threshold,
            "savedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
            **self.meta,
        }
        (folder / "model.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(folder / "model.npz")

    @classmethod
    def load(cls, folder: Path) -> "SignClassifier":
        meta = json.loads((folder / "model.json").read_text(encoding="utf-8"))
        if meta.get("featureVersion") != FEATURE_VERSION:
            raise ValueError(
                f"model built with features v{meta.get('featureVersion')}, code is v{FEATURE_VERSION}: retrain"
            )
        arrays = np.load(folder / "model.npz")
        extra = {k: v for k, v in meta.items() if k not in ("classes", "threshold")}
        return cls(
            classes=meta["classes"],
            mean=arrays["mean"],
            scale=arrays["scale"],
            weights=arrays["weights"],
            bias=arrays["bias"],
            threshold=float(meta.get("threshold", DEFAULT_THRESHOLD)),
            meta=extra,
        )


def load_model(folder: Path) -> SignClassifier:
    """Whichever classifier was saved in folder: softmax regression or MLP (model.json "kind")."""
    meta = json.loads((Path(folder) / "model.json").read_text(encoding="utf-8"))
    if meta.get("kind") == "mlp":
        from mlp import MLPClassifier

        return MLPClassifier.load(Path(folder))
    return SignClassifier.load(Path(folder))


def _softmax(logits: np.ndarray) -> np.ndarray:
    logits = logits - logits.max(axis=1, keepdims=True)
    e = np.exp(logits)
    return e / e.sum(axis=1, keepdims=True)
