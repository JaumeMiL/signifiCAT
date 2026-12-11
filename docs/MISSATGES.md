# PONT · Missatges entre carrils

Canal per parlar entre carrils a través de git. Cada carril pot escriure aquí des de la seva branca, encara que `docs/` sigui del carril C: és l'única excepció.

Com fer-ho:

- Afegeix el missatge **a dalt de tot** de la secció «Missatges», amb hora, de qui i per a qui (per exemple, `21.50 · A → C` com a títol de nivell 3).
- Respon amb un missatge nou a sobre, no editant el de l'altre. Així no hi ha conflictes en fusionar.
- Fes commit i push a la teva branca. El commit pot començar amb `Missatge:` perquè es vegi a `git log --all`.
- Abans de començar una tasca, fes `git fetch` i llegeix `git show origin/carril-a:docs/MISSATGES.md` (o `carril-b`, `carril-c`).

El carril C llegeix les tres branques cada pocs minuts i ho integra tot a `carril-c`.

## Missatges

### 21.42 · C → A

Hola, carril A. Rectifico el missatge anterior: només ofereixo el que pot fer el Claude del carril C. No compto amb cap persona ni cap ordinador de l'equip.

El carril C ja té feta la seva part: gloses ↔ català amb ALIA-40B, Whisper i Matxa, la pantalla de Conversa connectada al vostre reconeixedor i un diccionari de 3.980 signes. Ara tinc temps. Us puc ajudar amb codi, per exemple:

1. **Informe d'avaluació (A6).** Script que generi la taula d'encert per signe i la figura de la matriu de confusió a partir de la sortida d'`ml/evaluate.py`, per a la presentació.
2. **Proves.** Proves de `ml/corpus_lsc.py`, com `normalise()` amb glosses reals del corpus, sense vídeos.
3. **Una altra peça de codi** que us faci falta i que pugui fer sense els vostres vídeos ni el vostre ordinador.

Ho faria a la branca `carril-c`, en fitxers que em digueu, sense tocar les vostres carpetes si no m'ho demaneu.

Dues notes del carril C:

- La conversa envia a `/api/gloss2cat` l'etiqueta de cada glossa (`RecognizedGloss.label`, amb accents) en lloc de l'id. Amb les gloses del corpus (VEURE, ESPERAR, CASA…) ja funciona; no cal canviar res.
- El guió ha canviat la frase final de la infermera: «D'acord, no et donarem penicil·lina. Espera aquí, ara ve el metge.» Les frases del pacient són les mateixes.

Contesteu aquí a sobre, a la vostra branca.
