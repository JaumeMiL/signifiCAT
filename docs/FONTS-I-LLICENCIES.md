# signifiCAT · Fonts, llicències i atribucions

Què fa servir signifiCAT que no hem fet nosaltres, amb quina llicència i com s'atribueix. Redactat pel carril C el divendres 11/12 a les 23.25. **Cal que l'equip el revisi**: sobretot el punt de Mira què dic!

## Models d'IA (Aina Kit, via l'API de l'AINA Hack 2026)

| Model | Per a què a signifiCAT | On |
|---|---|---|
| **ALIA-40B** (BSC) | Gloses → català i català → gloses, sinònims de les gloses sense signe | `server/app/language_api.py` |
| **Whisper Large v3 català** | Veu de la infermera → text | `/api/stt` |
| **Matxa TTS** | Frase del pacient → veu en català | `/api/tts` |
| **CatDecide-1** | Només per avaluar: jutja si una traducció afegeix informació que no hi era | `server/app/language_eval.py` |

Els models es fan servir a través de l'API de la hackató amb la clau de l'equip. La clau es queda al servidor (`server/.env`) i no arriba mai al navegador ni a git.

## Dades de llengua de signes

| Font | Què n'agafem | Llicència | Atribució | On |
|---|---|---|---|---|
| **Vocabulari bàsic en LSC** (Wikimedia Commons) | Noms de ~1.075 signes per al diccionari; clips de l'avatar extrets dels vídeos | CC BY 3.0 | Secretaria de Política Lingüística, Generalitat de Catalunya. «Vocabulari bàsic en LSC», Wikimedia Commons | `server/lexicon/signs.json`, `assets/clips/commons/` |
| **Mira què dic!** (mqdic.edigital.cat, XTEC) | Noms de ~3.600 signes per al diccionari; clips de l'avatar extrets dels vídeos | **No declarada per als vídeos.** El codi del web és EUPL 1.2 | Departament d'Educació, XTEC. «Mira què dic! Diccionari multimèdia de la llengua de signes catalana» | `server/lexicon/signs.json`, `assets/clips/mqdic/` |
| **Wikisign LSC** (còpia a Internet Archive) | Clips de 212 signes i l'abecedari dactilològic | CC BY-SA 2.0 ES | Wikisign, comunitat de Wikisign LSC. Els clips derivats es comparteixen amb la mateixa llicència | `assets/clips/wikisign/` |
| **LSC-CARE** (BSC-LT, Hugging Face) | 12 exemples de gloses → català al prompt; partició de test per avaluar | CC BY 4.0 | Barcelona Supercomputing Center, «LSC-CARE», `BSC-LT/LSC-CARE` | `server/prompts/examples.json`, `server/app/language_eval.py` |
| **Corpus de referència de la LSC** (IEC) | Entrenament del reconeixement: punts clau dels signes anotats | CC BY 4.0 | Institut d'Estudis Catalans (2025), Corpus de referència de la llengua de signes catalana, DOI 10.2436/10.2500.22.1 | `ml/corpus_lsc.py`; les preses són a `data/` i a la branca `corpus-takes` |

**Pendent: Mira què dic!** La llicència dels vídeos no està declarada, i el pla inicial (PARALLEL.md) deia de no pujar-los a git fins que es confirmés. Ara hi ha clips derivats a `assets/clips/mqdic/`. Abans de publicar el repositori o de lliurar-lo, cal fer una de dues coses:
1. preguntar a l'XTEC o als mentors si se'n pot fer aquest ús;
2. si no hi ha resposta, treure `assets/clips/mqdic/` del que es publica i deixar que l'avatar faci servir Commons i Wikisign, o lletregi.

Els noms dels signes (paraules soles) no són obra protegida; el diccionari `server/lexicon/signs.json` els pot conservar.

## Programari

| Peça | Llicència |
|---|---|
| MediaPipe Tasks (Google) i els models de cos i mans | Apache 2.0 |
| three.js | MIT |
| FastAPI, Uvicorn, NumPy | MIT / BSD |
| Vite, TypeScript, Vitest, Playwright | MIT / Apache 2.0 |
| Model humà de l'avatar 3D (Microsoft Rocketbox), si es fa servir | MIT |

## Text per a la diapositiva de crèdits

> signifiCAT fa servir ALIA-40B, Whisper Large v3 català i Matxa de l'Aina Kit. Signes de: Vocabulari bàsic en LSC (Secretaria de Política Lingüística, CC BY 3.0), Wikisign LSC (CC BY-SA 2.0 ES) i Mira què dic! (XTEC). Reconeixement entrenat amb el Corpus de referència de la LSC (IEC, CC BY 4.0). Exemples i avaluació amb LSC-CARE (BSC, CC BY 4.0).
