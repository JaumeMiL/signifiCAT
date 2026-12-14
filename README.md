<p align="center">
  <a href="https://signifi.cat/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="web/public/brand/significat-blanc.svg">
      <img src="web/public/brand/significat-negre.svg" alt="signifiCAT" width="300">
    </picture>
  </a>
</p>

<h1 align="center">Una conversa en català i en llengua de signes catalana</h1>

<p align="center">
  Parla o escriu en català i un avatar 3D ho expressa en LSC.<br>
  Fes els signes davant la càmera i signifiCAT els converteix en text i veu en català.
</p>

<p align="center">
  <strong><a href="https://signifi.cat/#/demo">Prova signifiCAT al navegador</a></strong> ·
  <a href="https://signifi.cat/demo/">Vídeo de la demo (1:56)</a> ·
  <a href="https://signifi.cat/slides/">Presentació</a>
</p>

<p align="center">
  Creat per <strong>alquerIA</strong> a l’<a href="https://eurecat.org/calendari/aina-hack-2026/">AINA Hack 2026</a>,
  amb els models del Projecte Aina.
</p>

<p align="center">
  <a href="https://signifi.cat/demo/">
    <img src="docs/img/extensio-3cat.jpg" width="900" alt="L’avatar de signifiCAT interpreta un vídeo de Les Tres Bessones al costat del reproductor de 3Cat">
  </a>
</p>

## Prova els dos sentits

1. **Del català als signes.** Obre la [demo web](https://signifi.cat/#/demo), escriu «Bon dia» i prem **Interpreta**. Pots ajustar la velocitat de l’avatar.
2. **Dels signes al català.** Canvia a **Signes → Parla** i prem **Prova amb el vídeo** per veure un exemple sense activar la càmera. També pots provar-ho signant tu. El reconeixement de la demo funciona al navegador i el vídeo de la càmera s’hi queda.

## Què fa

| Situació | Com hi intervé signifiCAT |
| --- | --- |
| **Mires un vídeo** | L’avatar interpreta en LSC al costat del reproductor a 3Cat, YouTube o TikTok. |
| **Llegeixes una pàgina** | Selecciona un fragment i tria **Interpreta en LSC** al menú de Chrome. L’extensió segueix el text a mesura que l’avatar el signa. |
| **Vols escriure amb signes** | Obre l’extensió amb el cursor en un camp de text. Converteix els signes en una frase en català i la insereix al camp. |
| **Tens el mòbil a mà** | Afegeix [signifi.cat](https://signifi.cat/#/mobil) a la pantalla d’inici per obrir l’intèrpret com una app. |

<p align="center">
  <img src="docs/img/web.png" alt="L’extensió interpreta en LSC el text seleccionat d’un tràmit" width="440">
  <img src="docs/img/escriu-amb-signes.png" alt="Escriu amb signes insereix al camp del missatge la frase reconeguda en català" width="440">
</p>

[Descarrega l’extensió de Chrome](https://signifi.cat/significat-chrome.zip) · [Guia d’instal·lació i ús](extension/README.md)

## Com funciona

**Català → LSC.** Whisper transcriu la veu en català i ALIA-40B genera les gloses, els noms dels signes en l’ordre de la LSC. El diccionari de **3.980 entrades** connecta les gloses amb els moviments de l’avatar 3D. L’alfabet dactilològic permet lletrejar noms.

**LSC → català.** MediaPipe segueix les mans i el cos. Un model propi, entrenat amb el Corpus de referència de la LSC de l’IEC, reconeix els signes. En el mode amb servidor, ALIA-40B compon la frase i Matxa la diu en català. La demo pública incorpora el reconeixedor i la conversió a text dins del navegador.

En 42 frases de prova, el **91 % de les gloses generades per ALIA-40B** tenien una entrada al diccionari. Pots reproduir la mesura amb `cd server && uv run python -m app.language_eval --cat2gloss`. [Corpus i entrenament](docs/CORPUS.md)

### Models d’AINA Kit

| Model | Funció |
| --- | --- |
| [Whisper Large v3 per al català](https://huggingface.co/projecte-aina/whisper-large-v3-ca-3catparla) | Transcriu la veu en català. |
| [ALIA-40B](https://huggingface.co/BSC-LT/ALIA-40b) | Converteix el català en gloses de LSC i les gloses en frases en català. |
| [Matxa](https://huggingface.co/projecte-aina/matxa-tts-cat-multiaccent) i [alVoCat](https://huggingface.co/projecte-aina/alvocat-vocos-22khz) | Donen veu a la frase reconeguda. |

## Vídeo i presentació

[Veure el vídeo](https://signifi.cat/demo/) · [Veure les diapositives](https://signifi.cat/slides/) ·
[PDF](web/public/slides/signifiCAT-presentacio.pdf) · [PowerPoint](web/public/slides/signifiCAT-presentacio.pptx)

## Posada en marxa

Cal [`uv`](https://docs.astral.sh/uv/) (Python), Node 22 o posterior i Chrome.

```bash
make setup     # dependències de Python i Node, i els models de MediaPipe
```

Configura la clau de l’API de l’AINA Hack al fitxer local `server/.env`.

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

Per fer la prova local amb el guió de demostració, executa `PONT_OFFLINE=1 make server`.

### Compila la demo web

La demo de [signifi.cat](https://signifi.cat/) es publica amb [GitHub Pages](.github/workflows/pages.yml) i funciona al navegador.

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

A `chrome://extensions`, activa el **Mode de desenvolupador**, prem **Carrega descomprimida** i tria `extension/dist`. «Escriu amb signes» fa servir el model del navegador. Per interpretar vídeos i text seleccionat, engega el servidor seguint la [guia de l’extensió](extension/README.md).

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

Consulta les [fonts i llicències dels models, el corpus, els signes i l’avatar](docs/FONTS-I-LLICENCIES.md) i la [declaració d’ús d’IA](docs/US-IA.md).

### Llicència del codi

**Tots els drets reservats.** Queda prohibit copiar, modificar o redistribuir el codi original de signifiCAT, totalment o parcialment. Consulta el [fitxer LICENSE](LICENSE).

## Equip

**alquerIA**, a l'AINA Hack 2026 (Barcelona, 11 i 12 de desembre de 2026).

<table>
  <tr>
    <td align="center"><img src="web/public/team/adrover.jpg" width="96" alt=""><br><a href="https://www.linkedin.com/in/sergi-adrover/"><strong>Sergi Adrover</strong></a><br><sub>Màster en Ciberseguretat</sub></td>
    <td align="center"><img src="web/public/team/mora.jpg" width="96" alt=""><br><a href="https://www.linkedin.com/in/jaumemil"><strong>Jaume Mora</strong></a><br><sub>Màster en Computer Vision</sub></td>
    <td align="center"><img src="web/public/team/pumares.jpg" width="96" alt=""><br><a href="https://www.linkedin.com/in/irenepumares/"><strong>Irene Pumares</strong></a><br><sub>Màster en Computer Vision</sub></td>
  </tr>
</table>
