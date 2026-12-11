# Corpus LSC: extracció repartida entre els tres ordinadors

El reconeixement general (carril A) s'entrena amb el Corpus de referència de la LSC de l'IEC
(CC BY 4.0, DOI 10.2436/10.2500.22.1): 147 vídeos, 45 persones sordes, 241 signes amb 20 exemples o més
(15.335 exemples). Treure'n els punts va per CPU (~1,2 s per signe), unes 4-5 hores en un sol ordinador.
Repartit en tres, ~1,5 hores.

`assets/corpus_lsc/shards.json` reparteix els vídeos en 3 parts amb el mateix nombre de signes:

| Part | Qui | Vídeos | Signes |
|---|---|---|---|
| 0 | carril A | 48 | ~5.090 |
| 1 | carril B | 50 | ~5.090 |
| 2 | qui acabi primer (A o B) | 49 | ~5.090 |

## Què ha de fer cada ordinador (carril B: `--shard 1`; la 2, qui acabi primer)

No cal canviar de branca: un worktree a part amb `carril-a`.

```bash
git fetch origin
git worktree add ../pont-corpus origin/carril-a
cd ../pont-corpus
(cd web && npm run fetch-models)          # models de MediaPipe a web/public/models
uv run --project server python ml/corpus_lsc.py download --shard 1   # .eaf (20 MB) + els vídeos de la part (~2 GB)
uv run --project server python ml/corpus_lsc.py extract  --shard 1   # punts -> data/takes/corpus (es pot reprendre)
uv run --project server python ml/corpus_lsc.py pack     --shard 1   # -> data/corpus_lsc/shard-1.tar.xz
```

Després, pujar el paquet a la branca `corpus-takes` (cada part és un fitxer diferent: no hi ha conflictes):

```bash
git worktree add -B corpus-takes ../pont-takes origin/corpus-takes
cp data/corpus_lsc/shard-1.tar.xz ../pont-takes/
cd ../pont-takes && git add shard-1.tar.xz && git commit -m "Corpus LSC: part 1" \
  && git pull --rebase origin corpus-takes && git push origin corpus-takes
```

Cada part fa uns 50 MB (xz). Es pot pujar un paquet a mitges i tornar a fer `pack` i pujar-lo quan acabi.

`extract` deixa lliures 2 nuclis; `--workers N` ho canvia. Si un ordinador no pot, el carril A fa la seva part.

## Carril A

Baixa els paquets de `corpus-takes`, fa `unpack`, entrena amb `ml/train.py --sets rec-n1,rec-n2,rec-reject,corpus`
i deixa el model a `assets/model/`. El reconeixedor emet els ids sense accents (`BE`, `ESPERAR`) i l'etiqueta
amb accents (`BÉ`) a `label`; el contracte no canvia.
