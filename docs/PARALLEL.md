# signifiCAT · Treball en paral·lel des de tres dispositius

Redactat divendres 11/12 a les 20.45. Complementa [PLA.md](PLA.md): allà hi ha l'abast i els riscos; aquí, qui fa què i com no trepitjar-se.

## 1. Idea

Tres carrils, un per dispositiu. Cada carril té les seves carpetes i ningú toca les dels altres. Els carrils es parlen per uns contractes ja escrits al codi, amb substituts que funcionen des d'ara: la conversa sencera ja fa la volta (pàgina **Conversa**) amb un reconeixedor manual, traducció de reserva i un avatar que mostra text. Cada carril canvia el seu substitut per la peça real sense que els altres hagin de tocar res.

| Carril | Fa | Dispositiu |
|---|---|---|
| **A · Reconeixement** | LSC → gloses: gravacions, classificador, reconeixement en directe | El portàtil i la càmera de la demo |
| **B · Avatar** | Gloses → signes: biblioteca de clips a partir dels conjunts de dades LSC, avatar | El Mac on ja hi ha la descàrrega i l'extractor |
| **C · Llengua i conversa** | Aina Kit (Salamandra, Whisper, veu), interfície de conversa, documentació | El tercer |

## 2. Regles comunes

**Git.** Cada dispositiu treballa a la seva branca i fa commits petits.

```bash
git clone https://github.com/JaumeMiL/ainahack2026.git && cd ainahack2026 && make setup
```

```bash
git switch -c carril-a
```

A cada punt de control: `git fetch`, `git rebase origin/main`, `make test`, i el carril C integra les tres branques a `main`. `main` sempre ha d'arrencar.

**Fitxers compartits.** Només es toquen avisant els altres dos, perquè són els únics on es pot xocar:

- `web/src/contracts.ts` · els contractes entre carrils
- `web/src/main.ts`, `server/app/main.py` · registre de pantalles i de rutes
- `shared/vocab.json` · llista de signes
- `web/src/styles.css` · estils de base (cada carril té el seu `styles.css` a la seva carpeta)
- `server/pyproject.toml`, `web/package.json` · dependències. Si hi ha conflicte als fitxers de bloqueig, es regeneren amb `uv lock` o `npm install`.

**Dades.** `data/` no va a git: hi ha les gravacions i els vídeos baixats, i es queden al dispositiu que els ha fet. `assets/` sí que hi va: és el que la demo necessita a qualsevol màquina (clips de l'avatar a `assets/clips/`, model entrenat a `assets/model/`).

**Proves.** Abans de pujar: `make test`. Abans de cada punt de control: `make e2e`.

## 3. Contractes

Estan a `web/src/contracts.ts` i a la capçalera de cada mòdul del servidor. Les proves de `server/tests/test_contracts.py` els comproven.

| Contracte | El dona | El fa servir | Substitut actual |
|---|---|---|---|
| `Recognizer`: avisa de cada glossa reconeguda i del final de la frase | A | C | Manual: `window.__pontSign('MAL')` i `window.__pontEndUtterance()` |
| `POST /api/classify`: fotogrames → glossa i confiança | A | A | Respon 503 fins que hi hagi model |
| `AvatarPlayer.play(gloses)`: signa i resol quan acaba | B | C | Mostra el text de cada glossa |
| `GET /api/clips`: índex de clips i lletres | B | B, C | Índex buit |
| `POST /api/gloss2cat`: gloses → frase | C | C | Ajunta les paraules |
| `POST /api/cat2gloss`: frase → gloses | C | C | Paraules que coincideixen amb el vocabulari |
| `POST /api/stt`, `POST /api/tts` | C | C | Responen 503 |

## 4. Conjunts de dades LSC

Comprovats avui. Wikisign no es pot tenir sencer; els altres tres sí que hi són.

| Font | Què té | Llicència | Per a què | Estat |
|---|---|---|---|---|
| **Vocabulari bàsic en LSC** (Wikimedia Commons) | 1.075 signes, vídeo 640×360. Té «mal de panxa», «mal de cap», dolor, estómac, febre, mareig, metge, infermera, hospital, urgències | CC BY 3.0, Secretaria de Política Lingüística | Clips de l'avatar. Referència per aprendre els signes | Accessible, llista per API |
| **Mira què dic!** (mqdic.edigital.cat) | 3.612 signes, mp4 directe i índex JSON. Té metge, dolor, al·lèrgia, pastilla, esperar, venir, tu, aquí, ara | No declarada per als vídeos | Clips de l'avatar per al que falti a Commons | Accessible. No es puja a git fins que es confirmi la llicència |
| **LSC-CARE** (Hugging Face, `BSC-LT/LSC-CARE`) | 2.784 frases mèdiques signades per 11 persones sordes, amb gloses i traducció. 2,8 GB | CC BY 4.0 | Exemples i avaluació reals per a Salamandra. Frases senceres per a l'avatar. És un recurs del BSC | Públic, sense restricció |
| **Wikisign LSC** (còpia a Internet Archive) | 247 dels 1.200 signes, 320×240. Té l'abecedari dactilològic sencer | CC BY-SA 2.0 ES | Lletrejar qualsevol paraula sense signe (noms de medicaments) | Descàrrega en marxa a `data/wikisign/` |

Cap font té MEDICAMENT ni PENICIL·LINA. MEDICAMENT es grava o es substitueix per PASTILLA; PENICIL·LINA es lletreja.

Ningú ha mirat encara si cada vídeo mostra el signe que diu el nom. Cal revisar-ho amb una persona signant, sobretot els signes del guió.

## 5. Carril A · Reconeixement

**Objectiu.** Un signe fet davant la càmera surt com a glossa amb la seva confiança.

**Carpetes pròpies.** `web/src/record/`, `web/src/review/`, `web/src/recognize/`, `web/src/capture/`, `server/app/takes_api.py`, `server/app/recognition_api.py`, `server/app/storage.py`, `ml/features.py`, `ml/train.py`, `ml/evaluate.py`, `assets/model/`.

| Ordre | Tasca | Fet quan |
|---|---|---|
| A1 | Gravar el nivell 1: les tres persones passen per aquest dispositiu, 20 minuts cadascuna (protocol a PLA.md, apartat 6) | 12 signes × 3 persones × 20 |
| A2 | Característiques, classificador i avaluació deixant fora una tanda i deixant fora una persona. Es pot començar amb preses simulades mentre es grava | Percentatge d'encert per signe i matriu de confusió |
| A3 | `POST /api/classify` amb el model desat a `assets/model/` | La prova del contracte passa amb un model real |
| A4 | Reconeixedor en directe: talla per pauses, classifica, aplica llindar. Substitueix l'interior de `createRecognizer` | Un signe a càmera arriba a la pàgina Conversa |
| A5 | Gravar el nivell 2 i la classe de rebuig. Tornar a gravar els signes que es confonen | Només si el control 1 surt bé |
| A6 | Informe amb la xifra per a la presentació | Una taula i una figura |

Opcional: mostrar el clip de referència de cada signe a la pantalla de gravació (ve del carril B per `GET /api/clips`).

**Arrencada per a Claude en aquest dispositiu**

> Llegeix docs/PLA.md i docs/PARALLEL.md. Ets el carril A (reconeixement). Treballa a la branca carril-a i toca només les carpetes del carril A. Comença per A2: característiques, classificador i avaluació sobre les preses de data/takes, de manera que es pugui reentrenar en segons. No canviïs web/src/contracts.ts sense avisar-me.

## 6. Carril B · Avatar

**Objectiu.** Donada una llista de gloses, l'avatar les signa. El que no té signe, ho lletreja.

**Carpetes pròpies.** `web/src/avatar/`, `server/app/clips_api.py`, `ml/landmarks.py`, `ml/clips.py`, `ml/clips_index.py`, `ml/wikisign_*.py` i els scripts nous de cada font, `assets/clips/`.

**Ja fet.** Extractor de vídeo a punts clau (`ml/landmarks.py`), conversió a clips en unitats de cos (`ml/clips.py`), índex amb lletres (`ml/clips_index.py`), descàrrega de Wikisign (`ml/wikisign_fetch.py`), servidor de clips. Provat amb un vídeo real: cos al 100 % dels fotogrames, mans al 75 %.

| Ordre | Tasca | Fet quan |
|---|---|---|
| B1 | Clips de Commons: llistar per API, baixar, extreure a `assets/clips/commons/` amb la seva atribució | Els signes del guió i els mèdics tenen clip |
| B2 | Clips de Wikisign: `ml/wikisign_extract.py`. Sobretot l'abecedari | `GET /api/clips` torna les lletres |
| B3 | Avatar: reproductor que encadena clips amb interpolació i postura de repòs, i lletreja el que no té signe. Substitueix l'interior de `createAvatar`. Banc de proves a la pàgina **Avatar** | Encadena tres signes i una paraula lletrejada |
| B4 | Clips de Mira què dic! per al que falti, a `data/clips/mqdic/` fins que es confirmi la llicència | Més de 3.000 signes disponibles en local |
| B5 | Revisar la qualitat dels clips del guió i gravar amb l'eina (conjunt «Avatar») els que faltin o surtin malament: MEDICAMENT segur | Els 8 signes del guió es llegeixen bé |
| B6 | Frases senceres de LSC-CARE per a les frases del guió de la infermera, si n'hi ha de semblants | Opcional |
| B7 | Personatge humanoide VRM, amb temps tancat | Només després del control 2 |

Ordre de preferència quan un signe és a més d'una font: gravació de l'equip, Commons, Mira què dic!, Wikisign.

### Missatges del carril B als altres carrils (divendres 21.45)

- **Tots:** `carril-b` ja porta fusionats `carril-a` (fins a cfb7cc7) i `carril-c` (fins a 161eaea). `make test` passa sencer (28 proves de servidor, 26 de web) i `node web/e2e/avatar.mjs` també.
- **Carril C:** el pas «Conversation loop» de `web/e2e/run.mjs` falla des que la pantalla de conversa és la nova: espera el text `MAL PANXA` a `#patient-glosses` i la frase `Mal panxa.`. És el vostre fitxer de pantalla; cal adaptar aquest pas o treure'l. La resta de `run.mjs` passa.
- **Carril C:** he canviat una línia de `server/app/main.py`: `language_api.router(clips_dir=assets_dir / "clips")`. Sense això, `test_contracts.py` llegia els clips reals del repositori i fallava quan n'hi ha (l'id passava a ser `AL_LERGIA`).
- **Carril C:** l'`id` de cada clip a `GET /api/clips` pot portar guions baixos (`AL_LERGIA`, `METGE_METGESSA`). L'avatar accepta tant aquest `id` com la paraula (`ALLERGIA`, `METGE`) o l'etiqueta.
- **Carril A:** els clips de Mira què dic! i de Commons són un signe aïllat per vídeo, d'un sol signant. Si us calen com a exemples extra per entrenar, els vídeos són a `data/mqdic/videos` i `data/commons/videos` en aquest dispositiu, i `ml/landmarks.py` en treu els punts amb els mateixos models.

### Estat del carril B (divendres 21.30)

Branca `carril-b`. Proves: `make test` i `node web/e2e/avatar.mjs`.

| Tasca | Estat |
|---|---|
| B1 Clips de Commons | **38 de 1.069 i baixant.** Wikimedia en deixa uns 8 cada 10 minuts. Es baixen primer els 422 signes que cap altra font té (ambulatori, antibiòtic, ansietat…). `ml/commons_fetch.py` reprèn on s'ha quedat |
| B2 Clips de Wikisign | Fet: 240 vídeos, 212 signes bons i l'abecedari sencer (29 lletres) |
| B3 Avatar | Fet. Encadena signes sense tornar al repòs, lletreja el que no té signe, mostra l'origen i la llicència dels clips. Banc de proves a la pàgina **Avatar** |
| B4 Clips de Mira què dic! | Fet: els 3.612 vídeos baixats i convertits. Els clips són a `assets/clips/mqdic`, **dins de git** per decisió de l'equip (11/12, 21.40). La llicència dels vídeos no consta; cada clip ho diu i n'indica l'origen. Els vídeos es queden fora de git |
| B5 Revisió de qualitat | Automàtica feta: fora de l'índex els clips amb la mà vista menys de la meitat del temps (195) i els de més de 8 s (11). L'avatar redreça els signants girats. **Ningú ha comprovat encara amb una persona signant que cada clip mostri el signe que diu** |

Com es fa servir des dels altres carrils:

- `GET /api/clips` torna `clips` (id, label, ref), `lookup` (paraula sense accents ni espais, en majúscules → clip) i `letters`.
- L'avatar busca cada glossa per `id` i després per `label` al `lookup`; si no la troba, la lletreja a partir de `label`. No cal que el carril C li digui `fingerspell`.
- Variants i parelles ja resoltes: «No (2)» respon a NO, «Metge - metgessa» a METGE i a METGESSA. Equivalències a mà a `assets/clips/aliases.json` (MAL → DOLOR, MEDICAMENT → PASTILLA…).
- El contenidor de l'avatar porta `data-avatar="idle|playing"` i `data-token` amb la posició de la glossa que s'està signant.

**Arrencada per a Claude en aquest dispositiu**

> Llegeix docs/PLA.md i docs/PARALLEL.md. Ets el carril B (avatar). Treballa a la branca carril-b i toca només les carpetes del carril B. Comença per B1: baixa els vídeos de la categoria de Commons «Videos by Vocabulari bàsic en LSC», converteix-los en clips amb ml/landmarks.py i ml/clips.py i desa'ls a assets/clips/commons amb l'atribució CC BY 3.0. Després B3.

## 7. Carril C · Llengua i conversa

**Objectiu.** La conversa a dues bandes amb els recursos de l'Aina Kit, i tot el que es lliura al jurat.

**Carpetes pròpies.** `web/src/conversation/`, `server/app/language_api.py`, `server/app/aina.py`, `server/prompts/`, `docs/`, `README.md`.

| Ordre | Tasca | Fet quan |
|---|---|---|
| C1 | Aconseguir l'adreça i la clau de l'API i desar-la a `server/.env`. Client de l'API: xat, transcripció i veu | Les tres crides responen |
| C2 | Gloses → frase amb Salamandra. Exemples i joc de proves trets de LSC-CARE (columnes `glosses` i `output`). No pot afegir informació clínica | Passa el joc de proves |
| C3 | Frase → gloses en l'ordre de l'LSC, limitades als signes que hi ha a `GET /api/clips`. El que no hi és es marca per lletrejar | Passa el joc de proves |
| C4 | Micròfon amb prémer per parlar i Whisper. Veu de sortida | Una frase parlada arriba a l'avatar |
| C5 | Interfície de conversa: dues meitats, text gran, confirmació quan la confiança és baixa | El guió es fa sense teclat |
| C6 | Mode demo: respostes de reserva per a les quatre frases, mesura de temps | El guió funciona sense xarxa |
| C7 | README, llicències i atribucions de cada font, declaració d'ús d'IA, diapositives | Revisat per l'equip |

També: preguntar als mentors l'hora de lliurament, com es trien els finalistes i si coneixen una persona signant que validi els signes.

**Arrencada per a Claude en aquest dispositiu**

> Llegeix docs/PLA.md i docs/PARALLEL.md. Ets el carril C (llengua i conversa). Treballa a la branca carril-c i toca només les carpetes del carril C. La clau de l'API és a server/.env. Comença per C1 i C2: client de l'API de la hackató i gloses → frase amb Salamandra, amb exemples i proves trets dels fitxers parquet de BSC-LT/LSC-CARE.

### Estat del carril C (divendres 21.15)

Branca `carril-c`, que ja inclou `carril-a` fusionat. Tot provat contra l'API real.

| Tasca | Estat |
|---|---|
| C1 Client de l'API (`server/app/aina.py`) | Fet. Xat, CatDecide, Whisper i Matxa, amb memòria cau i reintent en 429. La clau és a `server/.env` |
| C2 Gloses → frase (ALIA-40B) | Fet. Guió 6/6. LSC-CARE (test): vegeu `uv run python -m app.language_eval` |
| C3 Frase → gloses | Fet i **general**: sense llista tancada. Es busca cada glossa al diccionari sencer (clips del carril B, ~4.000 noms de Commons i Mira què dic!) i el que no hi és es lletreja |
| C4 Micròfon i veu | Fet. Prémer per parlar (botó o espai), WAV 16 kHz → Whisper; veu Matxa de la frase del pacient |
| C5 Interfície de conversa | Primera versió: càmera i estat del reconeixedor del carril A, gloses amb confiança, «Ho he entès bé?» per sota de 0,6, paleta de signes per a la demo sense càmera, temps de cada pas |
| C6 Mode demo | Respostes de reserva del guió a `server/prompts/demo.json`; `PONT_OFFLINE=1` fa tota la conversa sense xarxa |
| C7 Documentació | En curs |

Canvis de contracte, compatibles amb el que ja hi havia:

- `POST /api/cat2gloss` torna cada glossa amb `fingerspell: true|false`. Amb `true` no hi ha signe conegut i l'avatar l'ha de lletrejar. L'`id` és el del clip del carril B si n'hi ha; si no, el de `vocab.json`; si no, l'etiqueta en majúscules sense accents. **Carril B:** perquè l'avatar trobi un signe n'hi ha prou que el clip tingui l'etiqueta (`label`) amb la paraula catalana; el servidor hi fa coincidir les gloses.
- `POST /api/gloss2cat` i `POST /api/cat2gloss` accepten `context` opcional (text lliure: «urgències d'un hospital», «una botiga»). Sense context, la traducció és neutra.
- `engine` val `alia-40b`, `demo` (resposta de reserva del guió) o `fallback` (paraula per paraula).
- `GET /api/language/status`: si l'API respon, mida del diccionari i durada de les últimes crides.
- Les proves no criden mai l'API (`server/tests/conftest.py` posa `PONT_OFFLINE=1`).

**Límit de l'API: 60 peticions per minut i 20 alhora per a tot l'equip.** Si un carril crida l'API en bucle, que hi posi pausa.

## 8. Punts de control

| Hora | A | B | C |
|---|---|---|---|
| 23.30 | 10 signes distingits amb les gravacions | Clips del guió a `assets/clips/` i avatar encadenant-los | Gloses → frase i frase → gloses amb Salamandra |
| 02.30 | Reconeixement en directe a la pàgina Conversa | Lletreig i biblioteca gran | Veu d'entrada i de sortida. **Una frase fa el camí sencer en cada direcció** |
| 07.00 | Nivell 2 o reforç dels signes febles | Decisió sobre l'humanoide | Interfície de conversa acabada |
| 11.00 | **El guió surt bé tres vegades seguides** | | |
| 13.00 | Congelació del codi | | |

Les regles de tall són a PLA.md, apartat 8.
