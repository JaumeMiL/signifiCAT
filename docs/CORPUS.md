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

## El model que hi ha a `assets/model/` (carril B, 12/12 03:00)

Entrenat amb les tres parts del Corpus (10.399 preses) i els 181 exemples de diccionari (`isolated`, només per entrenar).

| Vocabulari | Encert | Entre els 5 primers | Com s'ha mesurat |
| --- | --- | --- | --- |
| Tots els signes (254) | 35 % | 59 % | deixant fora els signants de la prova |
| Els 100 més freqüents | 44 % | 69 % | ídem |
| Els 60 més freqüents | 50 % | 74 % | ídem |
| Els 30 més freqüents | 56 % | 81 % | ídem |
| **Demo, 49 signes** (el model desat) | **65 %** | **88 %** | ídem; el vocabulari s'ha triat mirant quins signes s'encerten, o sigui que la xifra és optimista |
| Demo, signes de diccionari | 50 % | 76 % | entrenat només amb el Corpus, provat amb 46 exemples de diccionari: el que més s'assembla a signar davant la càmera |

El model de demo respon amb seguretat (llindar 0,85) un terç de les vegades i llavors encerta el 95 %; la resta
arriba a la Conversa amb confiança baixa i la Conversa pregunta «Ho he entès bé?». No té classe de rebuig: un
moviment que no és cap signe del vocabulari surt com el signe que més s'hi assembla.

Què ha fet pujar l'encert (254 signes, sense la part 0): 29 % el model anterior; 34 % descrivint la mà per angles,
distàncies entre dits i orientació del palmell en comptes dels 21 punts, més la posició respecte del nas i la boca,
una mà respecte de l'altra i el sentit del moviment (`ml/features.py`, versió 2); 37 % amb cinc xarxes que voten
(`ml/mlp.py`). No han ajudat: posar la mà dominant sempre al mateix costat, entrenar amb preses emmirallades,
més passos de temps, xarxes més grans ni retallar les preses a l'atzar.

Per refer-lo (70 s en un portàtil; `demo.txt` és la llista de sota, separada per comes):

```bash
uv run --project server python ml/corpus_lsc.py unpack
uv run --project server python ml/train.py --sets corpus,isolated --model mlp --only "$(cat demo.txt)"
```

Vocabulari de demo: AGRADAR, ARBRE, ASSOCIACIO, BE, BITLLES, BLAU, BUSCAR, CASA, CERVOL, CORRER, DESAPAREIXER, DINS,
DONA, DORMIR, DOS, ESCAPAR, ESCRIURE, ESPERAR, FI, FINESTRA, FINS, GAT, GOS, GRANOTA, HOME, JUGAR, LLEVAR-SE,
MIRAR-PRISMATICS, NIT, NO, OCELL, PASSAT, PEDRA, PENSAR, PERQUE, PERSEGUIR, PORTA, SEURE, SI, SORD, TAMBE, TRANQUIL,
TRENCAR, TROBAR, UN, VEURE, VIDRE, VOLAR, VOLER. Els que millor surten (més del 75 %): FINESTRA, DESAPAREIXER,
MIRAR-PRISMATICS, SEURE, GAT, BUSCAR, ESCAPAR, ARBRE, ESCRIURE, CERVOL. Frases que es poden provar: GOS BUSCAR GRANOTA,
GAT SEURE FINESTRA, CERVOL ESCAPAR, HOME ESCRIURE CASA.

### Comprovat a la web (`web/e2e/camera.mjs`, `npm run e2e:camera`)

La prova posa un vídeo de diccionari com a càmera del navegador i mira tot el camí de la Conversa: càmera →
MediaPipe → tall del signe en reposar les mans → `/api/classify` amb el model de `assets/model/` → frase.
Amb la GPU (`PONT_E2E_GPU=1`, 23 fotogrames per segon): GOS, BUSCAR, GAT, SEURE i FINESTRA, dues vegades cadascun,
10 de 10 llegits i la pàgina respon «Gos.», «Buscar.»… Els punts d'aquests vídeos són dins de l'entrenament: la prova
demostra que el navegador veu el mateix que el model va aprendre, no l'encert amb una persona nova (taula de dalt).

**La velocitat de MediaPipe compta molt.** Sense GPU (8 fotogrames per segon) el mateix vídeo es llegeix 1 de cada 4
vegades: es perden les mans massa sovint. A la demo cal MediaPipe amb GPU i veure 20 fotogrames per segon o més;
amb `?delegate=CPU` el reconeixement no és fiable.

**Com signar davant la càmera.** Mans avall i quietes mig segon abans de començar (el reconeixedor hi aprèn el repòs);
un signe, mans avall, el següent abans de 2,5 s; mans avall més de 2,5 s tanca la frase. Un signe de més de 4 s es talla.

**Provat i descartat:** entrenar també amb còpies de cada presa «com les filma una màquina lenta» (un fotograma de
cada 2 a 4, mans perdudes a estones). Amb dades netes no canvia res (66 % / 88 %) i a la prova de càmera sense GPU
tampoc (1 de 10 llegits, contra 2 de 10): a 8 fotogrames per segon el problema és que el signe es talla malament i
MediaPipe perd les mans, no el model. El reconeixedor diu ara a quina velocitat va (`recognizer.fps`).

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
