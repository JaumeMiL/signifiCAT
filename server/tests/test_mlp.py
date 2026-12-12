"""Contract and leave-one-signer-out checks for the NumPy MLP."""

import json
import sys
from pathlib import Path

import numpy as np
import pytest

ML = Path(__file__).resolve().parents[2] / "ml"
sys.path.insert(0, str(ML))

import evaluate  # noqa: E402
import synth  # noqa: E402
from dataset import Take  # noqa: E402
from features import FEATURE_VERSION, extract  # noqa: E402
from mlp import MLPClassifier, _validation_split  # noqa: E402
from model import REJECT, SignClassifier  # noqa: E402


def synthetic_takes(
    sets: dict[str, list[str]],
    sessions: tuple[str, ...],
    reps: int,
    seed: int,
) -> list[Take]:
    rng = np.random.default_rng(seed)
    examples = []
    for set_id, glosses in sets.items():
        for gloss in glosses:
            for signer in ("ada", "bru", "cai"):
                for session in sessions:
                    for rep in range(reps):
                        payload = synth.make_take(gloss, set_id, signer, session, rng)
                        examples.append(Take(
                            set=set_id,
                            gloss=gloss,
                            signer=signer,
                            session=session,
                            id=f"{set_id}-{gloss}-{signer}-{session}-{rep}",
                            path=Path(),
                            features=extract(payload["frames"], payload["video"]),
                            quality={},
                        ))
    return examples


def test_stratified_validation_keeps_rare_signs_in_training() -> None:
    target = np.repeat(np.arange(4), [39, 3, 3, 1])
    train, validation = _validation_split(target, np.random.default_rng(1))
    assert len(validation) == round(len(target) * 0.1)
    assert set(target[train]) == set(target)
    assert not np.intersect1d(train, validation).size
    np.testing.assert_array_equal(np.sort(np.r_[train, validation]), np.arange(len(target)))


def test_signer_holdout_matches_softmax(monkeypatch: pytest.MonkeyPatch) -> None:
    vocab = json.loads((ML.parent / "shared" / "vocab.json").read_text(encoding="utf-8"))
    sets = {
        group["id"]: [gloss["id"] for gloss in group["glosses"]]
        for group in vocab["sets"]
        if group["id"] in {"rec-n1", "rec-reject"}
    }
    takes = synthetic_takes(sets, ("t1", "t2"), reps=10, seed=0)
    baseline = evaluate.cross_validate(takes, "signer")
    monkeypatch.setattr(evaluate, "SignClassifier", MLPClassifier)
    results = evaluate.cross_validate(takes, "signer")
    assert len(results) == len(baseline) == len(takes)
    original = evaluate.summarise(baseline, 0.6)
    improved = evaluate.summarise(results, 0.6)
    assert improved["accuracy"] >= original["accuracy"]


def test_classification_round_trip(tmp_path: Path) -> None:
    sets = {"rec-n1": ["MAL", "PANXA", "SI", "NO"], "rec-reject": [REJECT]}
    takes = synthetic_takes(sets, ("t1",), reps=6, seed=42)
    x = np.stack([take.features for take in takes])
    y = [take.gloss for take in takes]
    model = MLPClassifier.fit(x, y, hidden_sizes=(64, 32))
    model.meta = {"testSigners": ["ada", "bru", "cai"]}
    model.threshold = 0.01
    model.save(tmp_path)
    restored = MLPClassifier.load(tmp_path)
    meta = json.loads((tmp_path / "model.json").read_text(encoding="utf-8"))
    assert meta["kind"] == "mlp"
    assert meta["featureVersion"] == FEATURE_VERSION
    assert meta["hiddenSizes"] == [64, 32]
    assert meta["members"] == len(model.weights) == len(restored.weights) == 5
    assert restored.classes == model.classes
    assert restored.meta["testSigners"] == model.meta["testSigners"]
    assert restored.threshold == model.threshold
    np.testing.assert_array_equal(restored.proba(x), model.proba(x))
    np.testing.assert_allclose(restored.proba(x[0]).sum(axis=1), 1.0, atol=1e-6)
    assert restored.predict(x[:3]) == y[:3]
    assert restored.predict(x[y.index(REJECT)]) == [REJECT]

    seen = synth.make_take("PANXA", "rec-n1", "dani", "t9", np.random.default_rng(19))
    frames, video = seen["frames"], seen["video"]
    answer = restored.classify(frames, video)
    assert answer == model.classify(frames, video)
    assert set(answer) == {"gloss", "confidence", "top", "threshold", "alternatives", "label"}
    assert answer["gloss"] == "PANXA"
    assert all(alt["gloss"] != REJECT for alt in answer["alternatives"])
    restored.threshold = 1.01
    assert restored.classify(frames, video)["gloss"] is None

    rejected = synth.make_take(REJECT, "rec-reject", "ada", "t1", np.random.default_rng(42))
    # Verify rejection on a learnt reject example, independently of threshold.
    restored.threshold = 0
    reject_row = y.index(REJECT)
    assert restored.classes[restored.proba(x[reject_row]).argmax()] == REJECT
    # This seeded example is distinct from the feature row above.
    assert restored.classify(rejected["frames"], rejected["video"])["gloss"] is None


def test_load_checks_kind_and_feature_version(tmp_path: Path) -> None:
    x = np.arange(12, dtype=np.float32).reshape(6, 2)
    y = ["A", "A", "A", "B", "B", "B"]
    SignClassifier.fit(x, y, epochs=1).save(tmp_path)
    with pytest.raises(ValueError, match="expected an MLP"):
        MLPClassifier.load(tmp_path)

    model = MLPClassifier.fit(x, y, epochs=1)
    model.save(tmp_path)
    meta_path = tmp_path / "model.json"
    old_meta = meta_path.read_text(encoding="utf-8")
    model.threshold = 0.8
    model.save(tmp_path)
    meta_path.write_text(old_meta)
    with pytest.raises(ValueError, match="different saves"):
        MLPClassifier.load(tmp_path)

    meta = json.loads(old_meta)
    meta["featureVersion"] += 1
    meta_path.write_text(json.dumps(meta))
    with pytest.raises(ValueError, match="retrain"):
        MLPClassifier.load(tmp_path)


def test_networks_vote_and_one_network_still_works() -> None:
    takes = synthetic_takes({"rec-n1": ["MAL", "PANXA", "SI", "NO"]}, ("t1",), reps=6, seed=3)
    x = np.stack([take.features for take in takes])
    y = [take.gloss for take in takes]
    single = MLPClassifier.fit(x, y, members=1)
    several = MLPClassifier.fit(x, y, members=3)
    assert len(single.weights) == 1 and len(several.weights) == 3
    # The first network of the vote is the single one: same seed, same held-out takes.
    np.testing.assert_array_equal(several.weights[0][0], single.weights[0][0])
    votes = [MLPClassifier(several.classes, several.mean, several.scale, (w,), (b,)).proba(x)
             for w, b in zip(several.weights, several.bias)]
    np.testing.assert_allclose(several.proba(x), np.mean(votes, axis=0), atol=1e-6)
    with pytest.raises(ValueError):
        MLPClassifier.fit(x, y, members=0)


def test_hand_shape_numbers_do_not_change_when_the_hand_turns() -> None:
    import features

    rng = np.random.default_rng(5)
    hand = rng.normal(size=(4, 21, 3))
    turn, _ = np.linalg.qr(rng.normal(size=(3, 3)))
    if np.linalg.det(turn) < 0:
        turn[:, 0] *= -1
    turned = hand @ turn.T * 1.7 + np.array([0.3, -0.2, 0.1])
    np.testing.assert_allclose(features._finger_angles(turned), features._finger_angles(hand), atol=1e-9)
    np.testing.assert_allclose(features._tip_distances(turned), features._tip_distances(hand), atol=1e-9)
    # The turn itself is told by the palm and finger directions.
    assert not np.allclose(features._orientation(turned, "right"), features._orientation(hand, "right"))

    take = synth.make_take("PANXA", "rec-n1", "dani", "t9", np.random.default_rng(19))
    assert extract(take["frames"], take["video"]).shape == (features.feature_size(),)


def test_export_for_the_browser_keeps_every_network(tmp_path: Path) -> None:
    import export_model

    takes = synthetic_takes({"rec-n1": ["MAL", "PANXA", "SI", "NO"]}, ("t1",), reps=6, seed=3)
    x = np.stack([take.features for take in takes])
    model = MLPClassifier.fit(x, [take.gloss for take in takes], members=2, hidden_sizes=(16,))
    model.meta = {"kind": "mlp", "labels": {"SI": "SÍ"}}
    manifest = export_model.export(model, tmp_path)
    saved = json.loads((tmp_path / "model.json").read_text(encoding="utf-8"))
    assert saved == manifest
    assert saved["featureVersion"] == FEATURE_VERSION and saved["networks"] == 2
    assert saved["layers"] == [[x.shape[1], 16], [16, 4]] and saved["labels"] == {"SI": "SÍ"}
    data = (tmp_path / "model.bin").read_bytes()
    assert len(data) == saved["bytes"] == x.shape[1] * 8 + 2 * (x.shape[1] * 16 + 16 + 16 * 4 + 4) * 2
    np.testing.assert_array_equal(np.frombuffer(data, "<f4", count=x.shape[1]), model.mean)
    first = np.frombuffer(data, "<f2", count=x.shape[1] * 16, offset=x.shape[1] * 8).reshape(x.shape[1], 16)
    np.testing.assert_allclose(first, model.weights[0][0], atol=2e-3)
    # What the browser computes with the halved weights is what this model answers.
    browser = export_model.halved(model)
    np.testing.assert_allclose(browser.proba(x), model.proba(x), atol=0.02)
