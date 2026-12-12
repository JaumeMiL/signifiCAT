# signifiCAT

Traductor bilateral entre la llengua de signes catalana (LSC) i el català, per a l'acollida d'un pacient sord a urgències. Prototip de l'Aina Hack 2026.

L'abast, les tasques i el calendari són a [docs/PLA.md](docs/PLA.md). El repartiment de la feina en tres dispositius, amb què toca a cadascun, és a [docs/PARALLEL.md](docs/PARALLEL.md).

## Posada en marxa

Cal `uv` (Python) i Node 22.

```bash
make setup
```

Després, en dos terminals:

```bash
make server
```

```bash
make web
```

Obre http://localhost:5173 amb Chrome i dona permís a la càmera.

## Gravar signes

1. A **Gravar**, escriu el teu nom, tria la tanda i el conjunt de signes i prem **Comença**.
2. Per a cada repetició: mans en repòs mentre el marc és blau, signa quan es torna taronja i sona el senyal, torna al repòs.
3. Espai fa pausa, Retrocés esborra l'última presa i la fletxa dreta salta el signe.
4. Si atures una tanda a mitges, en tornar a començar només es demana el que falta.
5. A **Revisar** hi ha el progrés per signe i persona. Cada presa es pot reproduir i esborrar.

Només es desen els punts clau del cos i les mans, a `data/takes/`. No es desa vídeo.

## Llengua i veu (Aina Kit)

La clau de l'API de la hackató va a `server/.env` (no va a git):

```
AINA_API_KEY=sk-...
AINA_TTS_VOICE=2
```

- Gloses ↔ català amb ALIA-40B, veu → text amb Whisper Large v3 català, text → veu amb Matxa. La clau no surt mai del servidor.
- Català → gloses fa servir tots els signes del diccionari `server/lexicon/signs.json`. Per refrescar-lo: `cd server && uv run python -m app.lexicon`.
- Sense xarxa: `PONT_OFFLINE=1 make server`. El guió de la demo continua funcionant amb les respostes de `server/prompts/demo.json`.
- Qualitat de gloses → català sobre LSC-CARE: `cd server && uv run python -m app.language_eval`.
- A **Conversa**, mantén premut el botó del micròfon (o l'espai) per parlar. Amb `?demo` a l'adreça surt una paleta per signar a mà sense càmera. Amb Maj+clic, el signe entra com a dubtós.

## Proves

```bash
make test
```

```bash
make e2e
```

`make e2e` fa una tanda sencera amb un signant simulat contra un servidor i una carpeta de dades temporals.
