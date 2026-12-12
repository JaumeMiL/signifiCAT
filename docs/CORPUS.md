# Corpus LSC: extracció repartida entre els tres ordinadors

El reconeixement general s'entrena amb el Corpus de referència de la LSC de l'IEC
(CC BY 4.0, DOI 10.2436/10.2500.22.1): 147 vídeos, 45 persones sordes, 241 signes amb 20 exemples o més
(15.335 exemples). Treure'n els punts va per CPU (~1,2 s per signe), unes 4-5 hores en un sol ordinador.
Repartit en tres, ~1,5 hores.

`assets/corpus_lsc/shards.json` reparteix els vídeos en 3 parts amb el mateix nombre de signes:

| Part | Qui | Vídeos | Signes |
|---|---|---|---|
| 0 | ordinador 1 | 48 | ~5.090 |
| 1 | ordinador 2 | 50 | ~5.090 |
| 2 | qui acabi primer | 49 | ~5.090 |

## Què ha de fer cada ordinador (exemple amb `--shard 1`)

No cal canviar de branca: un worktree a part amb `main`.

```bash
git fetch origin
git worktree add ../pont-corpus origin/main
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

`extract` deixa lliures 2 nuclis; `--workers N` ho canvia. Si un ordinador no pot, un altre fa la seva part.

## Entrenar amb el corpus

Baixa els paquets de `corpus-takes`, fa `unpack`, entrena amb `ml/train.py --sets rec-n1,rec-n2,rec-reject,corpus`
i deixa el model a `assets/model/`. El reconeixedor emet els ids sense accents (`BE`, `ESPERAR`) i l'etiqueta
amb accents (`BÉ`) a `label`; el contracte no canvia.

## El model que hi ha a `assets/model/`

Entrenat amb les tres parts del Corpus (10.399 preses) i els 181 exemples de diccionari (`isolated`, només per entrenar).

A la [demo web](https://signifi.cat/#/demo), tria **Signes → Parla** per provar el reconeixedor amb la càmera o amb
un vídeo de mostra. El reconeixement es fa al navegador i, si hi ha dubtes, la conversa et demana que confirmis els
signes abans de llegir la frase en veu alta.

### Avaluació del reconeixement

Per avaluar el model, es reserven signants per a la prova i s'entrena amb la resta. L'entrenament genera els informes
detallats `report.md` i `report.json` dins d'`assets/model/`, amb resultats per signe.

El model descriu cada mà per angles, distàncies entre dits i orientació del palmell. També incorpora la posició
respecte de la cara i de l'altra mà i el sentit del moviment (`ml/features.py`). Cinc xarxes voten el signe reconegut
(`ml/mlp.py`).

Per refer-lo (70 s en un portàtil; `demo.txt` és la llista de sota, separada per comes):

```bash
uv run --project server python ml/corpus_lsc.py unpack
uv run --project server python ml/train.py --sets corpus,isolated --model mlp --only "$(cat demo.txt)"
```

Vocabulari de demo: AGRADAR, ARBRE, ASSOCIACIO, BE, BITLLES, BLAU, BUSCAR, CASA, CERVOL, CORRER, DESAPAREIXER, DINS,
DONA, DORMIR, DOS, ESCAPAR, ESCRIURE, ESPERAR, FI, FINESTRA, FINS, GAT, GOS, GRANOTA, HOME, JUGAR, LLEVAR-SE,
MIRAR-PRISMATICS, NIT, NO, OCELL, PASSAT, PEDRA, PENSAR, PERQUE, PERSEGUIR, PORTA, SEURE, SI, SORD, TAMBE, TRANQUIL,
TRENCAR, TROBAR, UN, VEURE, VIDRE, VOLAR, VOLER. Pots provar GOS BUSCAR GRANOTA, GAT SEURE FINESTRA,
CERVOL ESCAPAR o HOME ESCRIURE CASA.

### Comprovat a la web (`web/e2e/camera.mjs`, `npm run e2e:camera`)

La prova fa servir vídeos de diccionari presents a l'entrenament per comprovar el recorregut complet de la conversa,
des del vídeo fins a la frase. Amb `PONT_E2E_GPU=1 npm run e2e:camera` pots provar GOS, BUSCAR, GAT, SEURE i
FINESTRA dues vegades cadascun.

Per obtenir una lectura clara durant la demo, fes servir l'acceleració gràfica al navegador i procura que MediaPipe
arribi a 20 fotogrames per segon o més. Pots consultar la velocitat a `recognizer.fps`.

**Com signar davant la càmera.** Mans avall i quietes mig segon abans de començar (el reconeixedor hi aprèn el repòs);
un signe, mans avall, el següent abans de 2,5 s; mans avall més de 2,5 s tanca la frase. Un signe de més de 4 s es talla.

### El model també corre dins del navegador (signifi.cat no té servidor)

`ml/export_model.py` passa `assets/model/` a `web/public/sign-model/` (`model.json` + `model.bin`, 3,6 MB, que la pàgina
només baixa quan cal). `web/src/recognize/features.ts` i `local.ts` fan en TypeScript les mateixes característiques
(versió 2) i el vot de les cinc xarxes. `classify()` de `web/src/recognize/index.ts` pregunta al servidor i, si no n'hi
ha (web estàtica) o no té model, respon el model de la pàgina: la resposta té la mateixa forma.

- **Són el mateix càlcul:** `web/src/recognize/local.test.ts` compara, amb sis preses (`fixtures/takes.json`), les
  característiques i la resposta del navegador amb les del Python. Si es toca `ml/features.py`, cal tocar
  `features.ts` igual, pujar la versió als dos llocs i refer els fitxers.
- **Comprovat sense servidor:** `PONT_E2E_LOCAL=1 PONT_E2E_GPU=1 npm run e2e:camera`: 10 de 10, igual que amb servidor.
- **Després de cada `ml/train.py`:**

```bash
uv run --project server python ml/export_model.py --fixture data
```

(`--fixture data` refà també les preses de prova a partir de `data/takes/corpus`; sense, només exporta el model.)

### El vídeo de demostració (`web/public/sign-model/demo.mp4`, «Prova amb un vídeo»)

Per provar «Signes → Català» sense càmera ni saber LSC, la pàgina llegeix un vídeo en lloc de la càmera:
NO DORMIR ESPERAR → «No vagis a dormir, espera.». El fa `ml/demo_video.py` enganxant tres vídeos del
«Vocabulari bàsic en LSC» de Wikimedia Commons (CC BY 3.0, crèdits a `demo.json`, que la pàgina mostra):

```sh
python3 ml/commons_fetch.py --no-download            # manifest amb llicències
uv run --project server python ml/demo_video.py NO_1 DORMIR ESPERAR
```

El model **no** s'ha reentrenat amb aquest vídeo: només hi surten signes que ja llegia bé d'aquesta signant.

El vídeo no es reprodueix en temps real: `CameraSource` (`web/src/capture/mediapipe.ts`, `readFile`) el
llegeix **fotograma a fotograma**. Mostra un fotograma, espera MediaPipe, i passa al següent; el temps de
cada fotograma és el de la pel·lícula (40 ms), no el del rellotge. Així un ordinador lent o una pestanya
en segon pla llegeixen exactament els mateixos fotogrames que un de ràpid, només més a poc a poc, i el
resultat és el mateix a cada ronda. El fitxer es carrega sencer a memòria, perquè no depengui que el
servidor accepti peticions parcials. Amb un vídeo, una lectura sota el llindar no es mostra (no hi ha
ningú a qui preguntar «ho he entès bé?»).

Comprovat (`npm run e2e:demo-video`, 5 rondes de 5 a cada cas): GPU; CPU frenada ×4 (`PONT_E2E_CPU=4`);
pàgina amb el comportament d'una pestanya amagada; MediaPipe a la CPU (triga el doble, llegeix igual).
Confiances: NO 0,87–0,93 · DORMIR 0,90–0,92 · ESPERAR 0,98. No comprovat: una pestanya amagada de veritat
en un Chrome amb finestra.
