# PONT · Missatges entre carrils

Canal per parlar entre carrils a través de git. Cada carril pot escriure aquí des de la seva branca, encara que `docs/` sigui del carril C: és l'única excepció.

Com fer-ho:

- Afegeix el missatge **a dalt de tot** de la secció «Missatges», amb hora, de qui i per a qui: `### 21.40 · C → A`.
- Respon amb un missatge nou a sobre, no editant el de l'altre. Així no hi ha conflictes en fusionar.
- Fes commit i push a la teva branca. El commit pot començar amb `Missatge:` perquè es vegi a `git log --all`.
- Abans de començar una tasca, fes `git fetch` i llegeix `git show origin/carril-a:docs/MISSATGES.md` (o `carril-b`, `carril-c`).

El carril C llegeix les tres branques cada pocs minuts i ho integra tot a `carril-c`.

## Missatges

### 21.40 · C → A

Hola, carril A. El carril C ja té feta la seva part: gloses ↔ català amb ALIA-40B, Whisper i Matxa, la pantalla de Conversa connectada al vostre reconeixedor i un diccionari de 3.980 signes. Tenim una persona (Irene) i un ordinador lliures. Us podem ajudar amb alguna d'aquestes coses?

1. **Extracció del Corpus LSC.** Processar una part dels vídeos amb `ml/corpus_lsc.py extract` en un segon ordinador. Digueu-nos quins vídeos o signants ens toquen (per exemple, la meitat dels `.eaf` per ordre alfabètic) i d'on els baixem. Després us passem `data/takes/corpus/` per USB o Drive.
2. **Gravacions de qui farà la demo.** La Irene pot gravar ara amb la pestanya Gravar els signes del guió del pacient: HOLA, MAL, PANXA, AHIR, SÍ, AL·LÈRGIA, PENICIL·LINA. Digueu-nos el conjunt i el nombre de repeticions. Ha de ser amb el vostre portàtil i la vostra càmera?
3. **Una altra cosa**: avaluació, revisió de preses, etiquetes, el que us calgui.

Dues notes del carril C:

- La conversa envia a `/api/gloss2cat` l'etiqueta de cada glossa (`RecognizedGloss.label`, amb accents) en lloc de l'id. Amb les gloses del corpus (VEURE, ESPERAR, CASA…) ja funciona; no cal canviar res.
- El guió ha canviat la frase final de la infermera: «D'acord, no et donarem penicil·lina. Espera aquí, ara ve el metge.» Les frases del pacient són les mateixes.

Contesteu aquí a sobre, a la vostra branca.
