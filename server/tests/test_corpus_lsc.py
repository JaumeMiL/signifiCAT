"""Lane A, written by lane C: the Corpus LSC reader on real gloss strings and a small .eaf. No videos, no network."""

import sys
from pathlib import Path

import pytest

ML = Path(__file__).resolve().parents[2] / "ml"
sys.path.insert(0, str(ML))

import corpus_lsc  # noqa: E402
from corpus_lsc import gloss_id, normalise, read_eaf, slug  # noqa: E402


@pytest.mark.parametrize(
    ("raw", "gloss"),
    [
        ("1VEURE3-2_rep", "VEURE"),
        ("1VEURE3-2_rep (1m)", "VEURE"),
        ("BUSCAR-5d", "BUSCAR"),
        ("1DONAR3", "DONAR"),
        ("ESPERAR", "ESPERAR"),
        ("SÍ", "SÍ"),
        ("SI", "SI"),
        ("CASA [dubte]", "CASA"),
        ("MAL-DE-CAP", "MAL-DE-CAP"),
        ("DORMIR-rep", "DORMIR"),
        ("PODER^NO", "PODER-NO"),
        ("TREBALLAR_antiga", "TREBALLAR"),
    ],
)
def test_normalise_keeps_the_lexical_sign(raw: str, gloss: str) -> None:
    assert normalise(raw) == gloss


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "   ",
        "IX1",
        "IX-PIT-5",
        "G",
        "G:bé",
        "g palmell amunt",
        'g"no sé"',
        "CL-2D",
        "DS-B",
        "DACT-P-E-R-E",
        "PU",
        "?",
        "XXX",
        "#BÉ",
        "INCOMPRENSIBLE",
        "5",
        "A",
    ],
)
def test_normalise_drops_what_is_not_a_lexical_sign(raw: str) -> None:
    assert normalise(raw) is None


def test_slug_and_gloss_id() -> None:
    assert slug("AL·LÈRGIA") == "ALLERGIA"  # the same id as shared/vocab.json
    assert slug("BÉ") == "BE"
    assert gloss_id("SÍ") == "SI"  # yes: the id of shared/vocab.json
    assert gloss_id("SI") == "SI_COND"  # if
    assert gloss_id("VEURE") == "VEURE"


EAF = """<?xml version="1.0" encoding="UTF-8"?>
<ANNOTATION_DOCUMENT>
  <HEADER>
    <MEDIA_DESCRIPTOR MEDIA_URL="file:///C:/corpus/CORPUS 00001 BF+DV.mp4" MIME_TYPE="video/mp4"/>
    <MEDIA_DESCRIPTOR MEDIA_URL="file:///C:/corpus/CORPUS 00001 BF+DV.wav" MIME_TYPE="audio/x-wav"/>
  </HEADER>
  <TIME_ORDER>
    <TIME_SLOT TIME_SLOT_ID="ts1" TIME_VALUE="1000"/>
    <TIME_SLOT TIME_SLOT_ID="ts2" TIME_VALUE="1600"/>
    <TIME_SLOT TIME_SLOT_ID="ts3" TIME_VALUE="2000"/>
    <TIME_SLOT TIME_SLOT_ID="ts4" TIME_VALUE="2100"/>
    <TIME_SLOT TIME_SLOT_ID="ts5" TIME_VALUE="3000"/>
    <TIME_SLOT TIME_SLOT_ID="ts6" TIME_VALUE="9000"/>
    <TIME_SLOT TIME_SLOT_ID="ts7" TIME_VALUE="9500"/>
  </TIME_ORDER>
  <TIER TIER_ID="Glossa mà activa S1">
    <ANNOTATION><ALIGNABLE_ANNOTATION ANNOTATION_ID="a1" TIME_SLOT_REF1="ts1" TIME_SLOT_REF2="ts2">
      <ANNOTATION_VALUE>1VEURE3-2_rep</ANNOTATION_VALUE></ALIGNABLE_ANNOTATION></ANNOTATION>
    <ANNOTATION><ALIGNABLE_ANNOTATION ANNOTATION_ID="a2" TIME_SLOT_REF1="ts2" TIME_SLOT_REF2="ts3">
      <ANNOTATION_VALUE>IX1</ANNOTATION_VALUE></ALIGNABLE_ANNOTATION></ANNOTATION>
    <ANNOTATION><ALIGNABLE_ANNOTATION ANNOTATION_ID="a3" TIME_SLOT_REF1="ts3" TIME_SLOT_REF2="ts4">
      <ANNOTATION_VALUE>CASA</ANNOTATION_VALUE></ALIGNABLE_ANNOTATION></ANNOTATION>
    <ANNOTATION><ALIGNABLE_ANNOTATION ANNOTATION_ID="a4" TIME_SLOT_REF1="ts5" TIME_SLOT_REF2="ts6">
      <ANNOTATION_VALUE>DORMIR</ANNOTATION_VALUE></ALIGNABLE_ANNOTATION></ANNOTATION>
  </TIER>
  <TIER TIER_ID="Glossa mà activa S2">
    <ANNOTATION><ALIGNABLE_ANNOTATION ANNOTATION_ID="b1" TIME_SLOT_REF1="ts6" TIME_SLOT_REF2="ts7">
      <ANNOTATION_VALUE>SÍ</ANNOTATION_VALUE></ALIGNABLE_ANNOTATION></ANNOTATION>
  </TIER>
  <TIER TIER_ID="Glossa mà passiva S1">
    <ANNOTATION><ALIGNABLE_ANNOTATION ANNOTATION_ID="c1" TIME_SLOT_REF1="ts1" TIME_SLOT_REF2="ts2">
      <ANNOTATION_VALUE>ESPERAR</ANNOTATION_VALUE></ALIGNABLE_ANNOTATION></ANNOTATION>
  </TIER>
</ANNOTATION_DOCUMENT>
"""


def test_read_eaf_takes_active_hand_lexical_signs_with_their_signer(tmp_path: Path) -> None:
    path = tmp_path / "CORPUS 00001 BF+DV.eaf"
    path.write_text(EAF, encoding="utf-8")
    tokens = read_eaf(path)
    # IX1 is pointing; CASA lasts 100 ms and DORMIR 6 s (outside 150-3000 ms); ESPERAR is on the passive hand.
    assert [(t.gloss, t.signer, t.speaker, t.start_ms, t.end_ms) for t in tokens] == [
        ("VEURE", "BF", 0, 1000, 1600),
        ("SÍ", "DV", 1, 9000, 9500),
    ]
    assert tokens[0].raw == "1VEURE3-2_rep"
    assert all(t.video == "CORPUS 00001 BF+DV.mp4" for t in tokens)  # the .mp4, not the .wav


def test_read_eaf_prefers_a_video_that_is_available(tmp_path: Path) -> None:
    text = EAF.replace(
        '<MEDIA_DESCRIPTOR MEDIA_URL="file:///C:/corpus/CORPUS 00001 BF+DV.wav"',
        '<MEDIA_DESCRIPTOR MEDIA_URL="file:///C:/corpus/CORPUS 00001 BF+DV (2).mp4"',
    )
    path = tmp_path / "CORPUS 00001 BF+DV.eaf"
    path.write_text(text, encoding="utf-8")
    assert {t.video for t in read_eaf(path, available={"CORPUS 00001 BF+DV (2).mp4"})} == {"CORPUS 00001 BF+DV (2).mp4"}
    assert {t.video for t in read_eaf(path, available={"un altre.mp4"})} == {"CORPUS 00001 BF+DV.mp4"}


def test_module_has_no_side_effects_on_import() -> None:
    # Importing must not need MediaPipe, videos or network: the server imports it in tests.
    assert corpus_lsc.CORPUS.name == "corpus_lsc"
