<p align="center">
  <a href="https://signifi.cat/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="web/public/brand/significat-blanc.svg">
      <img src="web/public/brand/significat-negre.svg" alt="signifiCAT" width="320">
    </picture>
  </a>
</p>

<p align="center"><strong>Un pont entre el català i la llengua de signes.</strong></p>

<p align="center">
  <a href="https://signifi.cat/"><strong>signifi.cat</strong></a> ·
  <a href="https://signifi.cat/demo/">Vídeo</a> ·
  <a href="https://signifi.cat/slides/">Presentació</a> ·
  <a href="#què-fa">Què fa</a> ·
  <a href="#com-funciona">Com funciona</a> ·
  <a href="#posada-en-marxa">Posada en marxa</a> ·
  <a href="#models-i-llicències">Llicències</a> ·
  <a href="#equip">Equip</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/AINA%20Hack-2026-16161c" alt="AINA Hack 2026">
  <img src="https://img.shields.io/badge/AINA%20Kit-Whisper%20%C2%B7%20ALIA--40B%20%C2%B7%20Matxa-16161c" alt="AINA Kit: Whisper, ALIA-40B, Matxa">
  <img src="https://img.shields.io/badge/llengua-LSC%20%E2%86%94%20catal%C3%A0-fcdd09" alt="LSC i català">
</p>

<p align="center">
  <img src="docs/img/web.png" alt="La web de signifiCAT: «Un pont entre el català i la llengua de signes», amb l’intèrpret virtual interpretant el text seleccionat d’un tràmit" width="900">
</p>

signifiCAT és un intèrpret virtual entre el català i la llengua de signes catalana (LSC). Parles o escrius en català i un avatar en 3D ho fa en LSC. Fas els signes davant la càmera i surt en català, escrit i en veu. Funciona a la web, en una extensió de Chrome per a qualsevol vídeo o pàgina, i com a app al mòbil.

L'hem fet a l'[AINA Hack 2026](https://eurecat.org/calendari/aina-hack-2026/) amb els models d'[AINA Kit](#models-daina-kit).

## Vídeo i presentació

<p align="center">
  <a href="https://youtu.be/Lcph9hB7Hy0"><img src="web/public/slides/d-7.jpg" alt="La diapositiva de la demo: el vídeo de signifiCAT a YouTube" width="440"></a>
  &nbsp;
  <a href="https://signifi.cat/slides/"><img src="web/public/slides/d-2.jpg" alt="La presentació de signifiCAT: Equip 5 · alquerIA" width="440"></a>
</p>

- **Vídeo de la demo** (1:56): [YouTube](https://youtu.be/Lcph9hB7Hy0) · [signifi.cat/demo](https://signifi.cat/demo/)
- **Presentació**: [signifi.cat/slides](https://signifi.cat/slides/) · [PowerPoint](web/public/slides/signifiCAT-presentacio.pptx) · [PDF](web/public/slides/signifiCAT-presentacio.pdf)


## Què fa

| | |
|---|---|
| **Parla → Signes** | Parles o escrius una frase en català i l'avatar la fa en LSC, a la velocitat que triïs (0,7×, 1× o 1,3×). |
| **Signes → Parla** | Fas els signes davant la càmera i surt la frase en català, en text i en veu. Es pot provar sense càmera amb un vídeo de mostra. |
| **Extensió de Chrome** | L'intèrpret apareix al costat de qualsevol vídeo de YouTube, TikTok o 3Cat, a partir dels subtítols o de l'àudio. Amb el botó dret, també interpreta el text que seleccionis en qualsevol web i marca la paraula que s'està dient. |
| **Escriu amb signes** | A l'extensió: poses el cursor en un camp de text de qualsevol web, fas els signes davant la càmera i s'hi escriu en català. Sense servidor: tot passa al navegador. |
| **App al mòbil** | La web s'instal·la a la pantalla d'inici i s'obre directament a l'intèrpret. |

<p align="center">
  <img src="docs/img/extensio-3cat.jpg" alt="L’extensió de Chrome sobre un capítol de Les Tres Bessones a 3Cat: l’intèrpret virtual al costat del vídeo" width="900">
</p>

<p align="center">
  <img src="docs/img/signes-parla.png" alt="Signes → Parla: la càmera llegeix els signes i a sota surt la frase en català" width="440">
  &nbsp;
  <img src="docs/img/escriu-amb-signes.png" alt="Escriu amb signes: el quadre de l'extensió escriu en català al camp de text" width="440">
</p>

## Com funciona

### Parla → Signes

```mermaid
flowchart LR
  A["🎙️ Veu en català"] --> B["Whisper Large v3<br/>veu → text"]
  T["⌨️ Text"] --> C
  B --> C["ALIA-40B<br/>català → gloses"]
  C --> D["Diccionari de signes<br/>3.980 entrades"]
  D --> E["Avatar 3D<br/>three.js"]
```

ALIA-40B escriu la frase com a **gloses**: el nom de cada signe, en l'ordre de la LSC («On és l'hospital?» → HOSPITAL ON). Cada glosa es busca al diccionari (plurals, femenins, sinònims i signes de dues paraules com BON DIA). Si una paraula no té signe, se'n busca un sinònim i, si no n'hi ha, es lletreja amb l'alfabet dactilològic. L'avatar encadena els clips de cada signe.

### Signes → Parla

```mermaid
flowchart LR
  A["📷 Càmera"] --> B["MediaPipe<br/>mans i cos"]
  B --> C["Tall per pauses<br/>un signe cada cop"]
  C --> D["Model propi<br/>5 xarxes que voten"]
  D --> E["Gloses → català<br/>ALIA-40B o gramàtica local"]
  E --> F["🔊 Veu<br/>Matxa o la del navegador"]
```

MediaPipe troba els punts de les mans i del cos a cada fotograma. Quan les mans tornen a baix, el tros de moviment passa al classificador: cinc xarxes petites entrenades amb el Corpus de referència de la LSC que voten el signe. Amb servidor, ALIA-40B fa la frase i Matxa la diu. A [signifi.cat](https://signifi.cat/) i a l'extensió no hi ha servidor: el model viatja amb la pàgina (4 MB) i una gramàtica petita fa la frase («NO DORMIR ESPERAR» → «No vagis a dormir, espera.»). El vídeo de la càmera no s'envia enlloc.

### Què hem mesurat

Del català a les gloses, en 42 frases generals, el **91 %** de les gloses que escriu ALIA-40B es troben al diccionari de signes. Per reproduir-ho: `cd server && uv run python -m app.language_eval --cat2gloss`. El detall del reconeixement és a [`docs/CORPUS.md`](docs/CORPUS.md).

## Models d'AINA Kit

| Model | Per a què | Llicència |
|---|---|---|
| [Whisper Large v3 · català](https://huggingface.co/projecte-aina/whisper-large-v3-ca-3catparla) | De la veu al text. | Apache 2.0 |
| [ALIA-40B](https://huggingface.co/BSC-LT/ALIA-40b) | Del català a les gloses, i de les gloses al català. | Apache 2.0 |
| [Matxa](https://huggingface.co/projecte-aina/matxa-tts-cat-multiaccent) + [alVoCat](https://huggingface.co/projecte-aina/alvocat-vocos-22khz) | Del text a la veu. | GPL 3.0 · CC BY-NC 4.0 |

Els fem servir a través de l'API de l'AINA Hack 2026 (compatible amb OpenAI).

## Posada en marxa

Cal [`uv`](https://docs.astral.sh/uv/) (Python), Node 22 o posterior i Chrome.

```bash
make setup     # dependències de Python i Node, i els models de MediaPipe
```

Posa la clau de l'API de l'AINA Hack a `server/.env` (no va a git):

```bash
AINA_API_KEY=sk-...
AINA_TTS_VOICE=2
```

En dos terminals:

```bash
make server    # http://localhost:8000
```

```bash
make web       # http://localhost:5173
```

Sense xarxa o sense clau, `PONT_OFFLINE=1 make server` respon amb el guió de la demo i paraula per paraula.

### La web pública (sense servidor)

És el que es publica a [signifi.cat](https://signifi.cat/) amb GitHub Pages ([`.github/workflows/pages.yml`](.github/workflows/pages.yml)): «Parla → Signes» amb la veu del navegador i «Signes → Parla» amb el model dins la pàgina.

```bash
npm ci --prefix web && npm run fetch-models --prefix web
node site/build.mjs --app
python3 -m http.server 8080 -d site/dist   # http://localhost:8080
```

### L'extensió de Chrome

```bash
npm ci --prefix web && npm run fetch-models --prefix web
node extension/build.mjs
```

A `chrome://extensions`, activa el **Mode de desenvolupador**, prem **Carrega descomprimida** i tria `extension/dist`. «Escriu amb signes» funciona sense servidor. L'intèrpret per a vídeos i text seleccionat necessita el servidor engegat. Més detalls a [`extension/README.md`](extension/README.md).

### Proves

```bash
make test      # servidor (pytest) i web (typecheck i vitest)
make e2e       # la web de punta a punta amb Playwright
node --test extension/test/*.test.mjs
```

## Estructura

```text
server/       FastAPI: veu, traducció, veu sintètica, clips i classificació de signes
  app/          aina.py (client d'AINA Kit), language_api.py, recognition_api.py…
  prompts/      instruccions i exemples per a ALIA-40B
  lexicon/      diccionari de signes (3.980 entrades)
web/          la web i l'app (Vite i TypeScript)
  src/conversation/   Parla → Signes i Signes → Parla, gramàtica local
  src/avatar3d/       l'avatar 3D
  src/recognize/      reconeixement de signes al navegador
  public/sign-model/  el model que viatja amb la pàgina
extension/    l'extensió de Chrome (vídeos, text seleccionat, Escriu amb signes)
ml/           entrenament del reconeixement i preparació dels clips
assets/       clips de l'avatar i el model entrenat
site/         build de la web pública per a GitHub Pages
docs/         fonts i llicències, declaració d'ús d'IA, corpus, pla
```

## Models i llicències

Tot el que fa servir signifiCAT i no hem fet nosaltres. També és a la web, a [Models i llicències](https://signifi.cat/#/llicencies), i amb més detall a [`docs/FONTS-I-LLICENCIES.md`](docs/FONTS-I-LLICENCIES.md).

| Font | De qui | Per a què | Llicència |
|---|---|---|---|
| Whisper Large v3 · català | Projecte Aina | De la veu al text | Apache 2.0 |
| ALIA-40B | Barcelona Supercomputing Center | Català ↔ gloses | Apache 2.0 |
| Matxa | Projecte Aina | Del text a la veu | GPL 3.0 |
| alVoCat | Projecte Aina | Vocoder de Matxa | CC BY-NC 4.0 |
| [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) | Microsoft | La persona en 3D | MIT |
| [three.js](https://threejs.org/) | Comunitat de three.js | L'avatar al navegador | MIT |
| Vocabulari bàsic en LSC | Secretaria de Política Lingüística, Generalitat de Catalunya | Vídeos de signes a Wikimedia Commons | CC BY 3.0 |
| Wikisign LSC | Comunitat de Wikisign | Signes i alfabet dactilològic | CC BY-SA 2.0 ES |
| Mira què dic! | Departament d'Educació, XTEC | Diccionari multimèdia de la LSC | No declarada |
| Corpus de referència de la LSC | Institut d'Estudis Catalans, 2025 | Entrenament del reconeixement | CC BY 4.0 |
| [MediaPipe](https://ai.google.dev/edge/mediapipe) | Google | Mans i cos a la imatge | Apache 2.0 |
| [LSC-CARE](https://huggingface.co/datasets/BSC-LT/LSC-CARE) | Barcelona Supercomputing Center | Exemples i avaluació de la traducció | CC BY 4.0 |

Com hem fet servir la IA per construir el projecte: [`docs/US-IA.md`](docs/US-IA.md).

## Equip

**alquerIA**, a l'AINA Hack 2026 (Barcelona, 11 i 12 de desembre de 2026).

<table>
  <tr>
    <td align="center"><img src="web/public/team/adrover.jpg" width="96" alt=""><br><a href="https://www.linkedin.com/in/sergi-adrover/"><strong>Sergi Adrover</strong></a><br><sub>Màster en Ciberseguretat</sub></td>
    <td align="center"><img src="web/public/team/mora.jpg" width="96" alt=""><br><a href="https://www.linkedin.com/in/jaumemil"><strong>Jaume Mora</strong></a><br><sub>Màster en Computer Vision</sub></td>
    <td align="center"><img src="web/public/team/pumares.jpg" width="96" alt=""><br><a href="https://www.linkedin.com/in/irenepumares/"><strong>Irene Pumares</strong></a><br><sub>Màster en Computer Vision</sub></td>
  </tr>
</table>
