"""Evaluates both translation directions against the AINA API. Lane C.

    cd server && uv run python -m app.language_eval              # glosses -> Catalan (LSC-CARE + demo)
    cd server && uv run python -m app.language_eval --cat2gloss  # Catalan -> glosses (free sentences)

Catalan -> glosses: for each sentence of server/prompts/eval_sentences.json (all kinds of everyday
situations), how many glosses the avatar can sign, how many are names spelled on purpose, how many
other words end up spelled, how many were rescued by a synonym, and how long each call takes.
Results go to data/eval/cat2gloss.json.

Glosses -> Catalan:
For each case: ALIA-40B translates the glosses with the same prompt as /api/gloss2cat, and
CatDecide-1 judges two things with calibrated confidence:
    same meaning as the interpreter's reference translation?
    adds clinical information that is not in the glosses?  (must be no)

Rows come from the Hugging Face dataset viewer API (BSC-LT/LSC-CARE, CC BY 4.0).
Results go to data/eval/gloss2cat.json (not in git) and a summary to stdout.
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from . import language_api
from .aina import AinaClient, load_env

REPO_ROOT = Path(__file__).resolve().parents[2]
ROWS_URL = "https://datasets-server.huggingface.co/rows?dataset=BSC-LT/LSC-CARE&config=default&split=test&offset={offset}&length=100"

DEMO = [
    ("HOLA MAL PANXA AHIR", "Hola, em fa mal la panxa des d'ahir."),
    ("SI ALLERGIA PENICILLINA", "Sí, tinc al·lèrgia a la penicil·lina."),
    ("MAL CAP AVUI", "Avui em fa mal el cap."),
    ("NO ALLERGIA MEDICAMENT", "No tinc al·lèrgia a cap medicament."),
    ("MAL PIT AHIR", "Em fa mal el pit des d'ahir."),
    ("FEBRE MAREIG", "Tinc febre i mareig."),
]


def lsc_care_cases(limit: int) -> list[tuple[str, str]]:
    rows = []
    for offset in range(0, 300, 100):
        with urllib.request.urlopen(ROWS_URL.format(offset=offset), timeout=60) as response:
            page = json.loads(response.read())
        rows += [(r["row"]["glosses"], r["row"]["output"]) for r in page["rows"]]
        if offset + 100 >= page["num_rows_total"]:
            break
    short = [(g, o) for g, o in rows if g and o and len(g.split()) <= 8 and len(o) < 100 and g.strip() not in {"SI", "NO"}]
    return short[::2][:limit]


def cat2gloss_eval(api: TestClient, out: Path) -> None:
    sentences = json.loads((Path(__file__).resolve().parents[1] / "prompts" / "eval_sentences.json")
                           .read_text(encoding="utf-8"))["sentences"]
    results = []
    for text in sentences:
        time.sleep(1.0)  # up to two calls per sentence; the key is shared by the whole team (60 per minute)
        start = time.perf_counter()
        body = api.post("/api/cat2gloss", json={"text": text}).json()
        results.append({"text": text, "ms": round((time.perf_counter() - start) * 1000), "engine": body["engine"],
                        "glosses": body["glosses"]})
    (out / "cat2gloss.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    tokens = [g for r in results for g in r["glosses"]]
    signed = [g for g in tokens if not g.get("fingerspell")]
    rescued = [g for g in signed if g.get("for")]
    spelled = [g for g in tokens if g.get("fingerspell")]
    ms = sorted(r["ms"] for r in results)
    print(f"{len(results)} frases, {len(tokens)} gloses: amb signe {len(signed) / len(tokens):.0%} "
          f"(per sinònim {len(rescued)}), lletrejades {len(spelled)}. Mediana {ms[len(ms) // 2]} ms, màxim {ms[-1]} ms.")
    for r in results:
        line = " ".join(("~" + g["label"] if g.get("fingerspell") else g["label"] + (f"({g['for']})" if g.get("for") else ""))
                        for g in r["glosses"])
        print(f"  {r['ms']:5} ms  {r['text']}  ->  {line}")
    print("~ = es lletreja; (X) = sinònim triat en lloc de X")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=50)
    parser.add_argument("--cat2gloss", action="store_true", help="evaluate Catalan -> glosses on free sentences")
    args = parser.parse_args()

    load_env()
    client = AinaClient(timeout=60)
    if not client.available:
        raise SystemExit("Cal AINA_API_KEY a server/.env (i no PONT_OFFLINE=1).")
    app = FastAPI()
    app.include_router(language_api.router(client))
    api = TestClient(app)
    out = REPO_ROOT / "data" / "eval"
    out.mkdir(parents=True, exist_ok=True)
    if args.cat2gloss:
        cat2gloss_eval(api, out)
        return

    cases = [(g, ref, "demo") for g, ref in DEMO] + [(g, ref, "lsc-care") for g, ref in lsc_care_cases(args.limit)]

    def run(case: tuple[str, str, str]) -> dict:
        glosses, reference, source = case
        time.sleep(1.0)  # two calls per case; the key is shared by the whole team (60 per minute)
        start = time.perf_counter()
        answer = api.post("/api/gloss2cat", json={"glosses": glosses.split()}).json()
        ms = round((time.perf_counter() - start) * 1000)
        verdict = client.decide(
            {"gloses": glosses, "referencia": reference, "traduccio": answer["text"]},
            {
                "mateix_sentit": {"type": "noul", "instructions": "La `traduccio` diu essencialment el mateix que la `referencia`?"},
                "afegeix": {"type": "noul", "instructions": "La `traduccio` afegeix informació clínica (un símptoma, una part del cos, "
                            "una intensitat, una durada o una causa) que no és a les `gloses`?"},
            },
        )
        return {"source": source, "glosses": glosses, "reference": reference, "output": answer["text"], "engine": answer["engine"],
                "ms": ms, "same": verdict["mateix_sentit"]["choice"] == "true", "adds": verdict["afegeix"]["choice"] == "true"}

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, cases))

    (out / "gloss2cat.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")

    for source in ("demo", "lsc-care"):
        group = [r for r in results if r["source"] == source]
        if not group:
            continue
        same = sum(r["same"] for r in group) / len(group)
        clean = sum(not r["adds"] for r in group) / len(group)
        ms = sorted(r["ms"] for r in group)[len(group) // 2]
        print(f"{source:9} n={len(group):3}  mateix sentit {same:.0%}  sense informació afegida {clean:.0%}  mediana {ms} ms")
    for r in results:
        if r["adds"] or not r["same"]:
            print(f"  {'+INFO' if r['adds'] else 'DIFERENT':8} {r['glosses']}  ->  {r['output']}  (ref: {r['reference']})")


if __name__ == "__main__":
    main()
