"""NumPy sign classifier for the larger Corpus LSC vocabulary.

A few small networks that differ only in their random start and in the takes they hold out
vote together: leaving one signer out on the Corpus LSC, five of them read 37 % of 254 signs
where one reads 34 %.
"""

from __future__ import annotations

import json
import os
import time
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from features import FEATURE_VERSION
from model import DEFAULT_THRESHOLD, SignClassifier, _softmax


def _validation_split(target: np.ndarray, rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray]:
    """Reserve about 10% of the takes, keeping each class represented in training."""
    counts = np.bincount(target)
    quotas = counts * 0.1
    reserved = quotas.astype(int)
    # Give the leftover slots to the largest remainders, shuffling ties.
    order = rng.permutation(len(counts))
    order = order[np.argsort(-(quotas - reserved)[order], kind="stable")]
    eligible = order[reserved[order] < counts[order] - 1]
    remaining = round(len(target) * 0.1) - reserved.sum()
    reserved[eligible[:remaining]] += 1

    train, validation = [], []
    for label, count in enumerate(reserved):
        rows = rng.permutation(np.flatnonzero(target == label))
        validation.extend(rows[:count])
        train.extend(rows[count:])
    return np.array(train, dtype=np.intp), np.array(validation, dtype=np.intp)


def _standardize(x: np.ndarray, mean: np.ndarray, scale: np.ndarray) -> np.ndarray:
    return np.clip((x - mean) / scale, -8, 8)


def _logits(x: np.ndarray, weights: tuple[np.ndarray, ...], bias: tuple[np.ndarray, ...]) -> np.ndarray:
    for weight, offset in zip(weights[:-1], bias[:-1]):
        x = np.maximum(x @ weight + offset, 0)
    return x @ weights[-1] + bias[-1]


def _batch_gradients(
    x: np.ndarray,
    labels: np.ndarray,
    sample_weight: np.ndarray,
    weights: tuple[np.ndarray, ...],
    bias: tuple[np.ndarray, ...],
    dropout: float,
    l2: float,
    rng: np.random.Generator,
) -> list[np.ndarray]:
    activations = [x]
    masks = []
    for weight, offset in zip(weights[:-1], bias[:-1]):
        hidden = np.maximum(activations[-1] @ weight + offset, 0)
        mask = (rng.random(hidden.shape, dtype=np.float32) >= dropout) / np.float32(1 - dropout)
        hidden *= mask
        masks.append(mask)
        activations.append(hidden)

    delta = _softmax(activations[-1] @ weights[-1] + bias[-1])
    delta[np.arange(len(labels)), labels] -= 1
    delta *= (sample_weight / sample_weight.sum())[:, None]
    weight_gradients, bias_gradients = [], []
    for layer in reversed(range(len(weights))):
        incoming = activations[layer]
        weight_gradients.append(incoming.T @ delta + l2 * weights[layer])
        bias_gradients.append(delta.sum(axis=0))
        if layer:
            delta = delta @ weights[layer].T
            delta *= incoming > 0
            delta *= masks[layer - 1]
    return [*reversed(weight_gradients), *reversed(bias_gradients)]


MEMBERS = 5
# Below this many takes one process trains every network faster than starting more.
PARALLEL_FROM = 2000


def _train_member(job: tuple) -> tuple[tuple[np.ndarray, ...], tuple[np.ndarray, ...]]:
    """One network on standardized features. Its seed picks the held-out takes and the start."""
    x, target, class_count, seed, l2, epochs, lr, hidden_sizes, batch_size, dropout, patience = job
    rng = np.random.default_rng(seed)
    train, validation = _validation_split(target, rng)
    training_x = x[train]
    training_y = target[train]
    # Moderate the weight of very rare signs, which have noisier estimates.
    counts = np.bincount(training_y, minlength=class_count)
    class_weight = np.sqrt(len(train) / (class_count * np.maximum(counts, 1))).astype(np.float32)
    # With one example per class there is no held-out set.
    validation_x, validation_y = training_x, training_y
    if validation.size:
        validation_x, validation_y = x[validation], target[validation]
    validation_weight = class_weight[validation_y]

    sizes = (x.shape[1], *hidden_sizes, class_count)
    weights = tuple(
        rng.standard_normal((left, right), dtype=np.float32) * np.float32(np.sqrt(2 / left))
        for left, right in zip(sizes, sizes[1:])
    )
    bias = tuple(np.zeros(size, dtype=np.float32) for size in sizes[1:])
    parameters = (*weights, *bias)
    first_moments = [np.zeros_like(p) for p in parameters]
    second_moments = [np.zeros_like(p) for p in parameters]
    best_loss = np.inf
    best_parameters = parameters
    stale_epochs = step = 0

    for _ in range(epochs):
        rows = rng.permutation(len(train))
        for start in range(0, len(rows), batch_size):
            batch = rows[start : start + batch_size]
            # Keep the augmentation small and work in standardized feature units.
            inputs = training_x[batch]
            inputs *= 1 + 0.05 * rng.standard_normal((len(batch), 1), dtype=np.float32)
            inputs += 0.02 * rng.standard_normal(inputs.shape, dtype=np.float32)
            labels = training_y[batch]
            gradients = _batch_gradients(inputs, labels, class_weight[labels], weights, bias, dropout, l2, rng)

            step += 1
            correction = np.sqrt(1 - 0.999**step)
            rate = lr * correction / (1 - 0.9**step)
            for parameter, first, second, gradient in zip(parameters, first_moments, second_moments, gradients):
                first *= 0.9
                first += 0.1 * gradient
                second *= 0.999
                second += 0.001 * np.square(gradient)
                parameter -= rate * first / (np.sqrt(second) + 1e-8 * correction)

        logits = _logits(validation_x, weights, bias)
        log_loss = np.logaddexp.reduce(logits, axis=1) - logits[np.arange(len(logits)), validation_y]
        loss = float(np.average(log_loss, weights=validation_weight))
        if loss < best_loss - 1e-4:
            best_loss = loss
            best_parameters = tuple(parameter.copy() for parameter in parameters)
            stale_epochs = 0
        else:
            stale_epochs += 1
            if stale_epochs == patience:
                break

    depth = len(weights)
    return best_parameters[:depth], best_parameters[depth:]


@dataclass
class MLPClassifier(SignClassifier):
    """Reuse the sign prediction and rejection contract with a few nonlinear networks that vote."""

    weights: tuple[tuple[np.ndarray, ...], ...]  # one tuple of layers per network
    bias: tuple[tuple[np.ndarray, ...], ...]

    @classmethod
    def fit(
        cls,
        x: np.ndarray,
        y: list[str],
        l2: float = 5e-3,
        epochs: int = 100,
        lr: float = 1e-3,
        seed: int = 0,
        *,
        hidden_sizes: tuple[int, ...] = (256,),
        batch_size: int = 128,
        dropout: float = 0.25,
        patience: int = 10,
        members: int = MEMBERS,
        workers: int | None = None,
    ) -> MLPClassifier:
        x = np.asarray(x, dtype=np.float32)
        if x.ndim != 2 or not x.size or len(x) != len(y):
            raise ValueError("fit needs a nonempty feature matrix with one label per row")
        if not np.isfinite(x).all():
            raise ValueError("features must be finite")
        if not 1 <= len(hidden_sizes) <= 2 or min(hidden_sizes) < 1:
            raise ValueError("use one or two positive hidden layer sizes")
        if not 0 <= dropout < 1 or min(batch_size, epochs, patience, members) < 1:
            raise ValueError("invalid dropout, batch size, epoch count, patience, or number of networks")
        if not np.isfinite([lr, l2]).all() or lr <= 0 or l2 < 0:
            raise ValueError("learning rate must be positive and L2 must be nonnegative")

        classes, target = np.unique(y, return_inverse=True)
        mean = x.mean(axis=0)
        scale = x.std(axis=0)
        scale[scale < 1e-6] = 1.0
        standardized = _standardize(x, mean, scale)
        jobs = [
            (standardized, target, len(classes), seed + member, l2, epochs, lr, hidden_sizes, batch_size, dropout, patience)
            for member in range(members)
        ]
        if workers is None:
            workers = min(members, max(1, (os.cpu_count() or 2) - 2)) if len(x) >= PARALLEL_FROM else 1
        if workers > 1:
            with ProcessPoolExecutor(max_workers=workers) as pool:
                trained = list(pool.map(_train_member, jobs))
        else:
            trained = [_train_member(job) for job in jobs]
        return cls(classes.tolist(), mean, scale, tuple(w for w, _ in trained), tuple(b for _, b in trained))

    def proba(self, x: np.ndarray) -> np.ndarray:
        features = _standardize(np.atleast_2d(np.asarray(x, dtype=np.float32)), self.mean, self.scale)
        votes = [_softmax(_logits(features, weights, bias)) for weights, bias in zip(self.weights, self.bias)]
        return np.mean(votes, axis=0)

    def save(self, folder: Path) -> None:
        folder.mkdir(parents=True, exist_ok=True)
        meta = {
            **self.meta,
            "savedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "kind": "mlp",
            "featureVersion": FEATURE_VERSION,
            "classes": self.classes,
            "threshold": self.threshold,
            "hiddenSizes": [len(offset) for offset in self.bias[0][:-1]],
            "members": len(self.weights),
        }
        manifest = json.dumps(meta, indent=2, ensure_ascii=False)
        with TemporaryDirectory(dir=folder) as scratch:
            tmp = Path(scratch)
            arrays = {"mean": self.mean, "scale": self.scale, "manifest": manifest}
            for member, (weights, bias) in enumerate(zip(self.weights, self.bias)):
                for layer, (weight, offset) in enumerate(zip(weights, bias)):
                    arrays[f"weights_{member}_{layer}"] = weight
                    arrays[f"bias_{member}_{layer}"] = offset
            np.savez_compressed(tmp / "model.npz", **arrays)
            (tmp / "model.json").write_text(manifest, encoding="utf-8")
            (tmp / "model.npz").replace(folder / "model.npz")
            (tmp / "model.json").replace(folder / "model.json")

    @classmethod
    def load(cls, folder: Path) -> MLPClassifier:
        manifest = (folder / "model.json").read_text(encoding="utf-8")
        meta = json.loads(manifest)
        if meta.get("kind") != "mlp":
            raise ValueError("expected an MLP model")
        if meta.get("featureVersion") != FEATURE_VERSION:
            raise ValueError(
                f"model built with features v{meta.get('featureVersion')}, code is v{FEATURE_VERSION}: retrain"
            )
        depth = len(meta["hiddenSizes"]) + 1
        members = range(int(meta.get("members", 1)))
        with np.load(folder / "model.npz", allow_pickle=False) as arrays:
            if json.loads(arrays["manifest"].item()) != meta:
                raise ValueError("model files are from different saves: retry or save the model again")
            return cls(
                classes=meta["classes"],
                mean=arrays["mean"],
                scale=arrays["scale"],
                weights=tuple(tuple(arrays[f"weights_{m}_{layer}"] for layer in range(depth)) for m in members),
                bias=tuple(tuple(arrays[f"bias_{m}_{layer}"] for layer in range(depth)) for m in members),
                threshold=float(meta.get("threshold", DEFAULT_THRESHOLD)),
                meta={key: value for key, value in meta.items() if key not in ("classes", "threshold")},
            )
