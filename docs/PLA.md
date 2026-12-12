# signifiCAT · Abast de l'MVP i pla d'execució

Redactat divendres 11/12 a les 19:45. Font: document inicial del traductor bilateral LSC ↔ català i web oficial de l'Aina Hack 2026.

Actualització de les 20.45: el repartiment en tres dispositius i els conjunts de dades LSC comprovats són a [PARALLEL.md](PARALLEL.md). Quan els dos documents no coincideixin, mana PARALLEL.md.

## 1. Situació

- La competició ja ha començat (inici 15.00 h de divendres). Presentacions dissabte a partir de les 16.30 h, 5 minuts per equip finalista.
- Queden unes 20 hores. El pla original era de 24 hores i comptava amb Wikisign; cal retallar.
- Criteris del jurat: ús de l'Aina Kit, cost i replicabilitat, usabilitat, disseny funcional de la idea, qualitat de la implementació.
- Per confirmar amb l'organització: hora límit de lliurament, com es trien els «equips finalistes», i què diuen les bases (13.3 i 13.4) sobre llicències.

## 2. Canvis respecte al document original

| Document original | MVP | Motiu |
|---|---|---|
| 30–50 signes reconeguts | 12 signes segurs, ampliables a 22 | Cada signe reconegut costa 60 gravacions. Dotze cobreixen el guió. |
| Un sol vocabulari | Dos vocabularis: el que signa el pacient (reconeixement) i el que signa l'avatar | L'avatar només necessita una gravació bona per signe, no seixanta. |
| Signació contínua | Signes aïllats, separats per una pausa amb les mans en repòs | Segmentar signació contínua és un problema de recerca. La pausa és fiable. |
| Postures de l'avatar extretes de Wikisign | Clips extrets de Commons, Mira què dic! i la part de Wikisign que es conserva; gravacions pròpies només per al que falti | lsc.wikisign.org està caigut i l'arxiu només en conserva 247 signes. Les altres fonts cobreixen més de 4.000. |
| Classificador LSTM o transformer | Classificador clàssic sobre seqüències de mida fixa; xarxa petita només si cal | Amb 60 mostres per signe s'entrena en segons i es pot reentrenar a la sala. |
| MMS-Player o sign.mt | Avatar propi amb three.js | Evita la GPL i dependències que no tenen LSC. |

Queda fora de l'MVP: dactilologia lletra a lletra, expressió facial com a gramàtica, ús de l'espai, persones que no hagin gravat mostres, LSC-CARE i el Corpus LSC (es mencionen com a futur).

## 3. Vocabulari

Ordre i forma de cada signe per validar amb una persona signant o intèrpret abans de gravar. Sense validació, a la presentació s'ha de dir.

**Reconeixement (signa el pacient)**

- Nivell 1, imprescindible (12): HOLA, SÍ, NO, MAL, PANXA, CAP, PIT, AHIR, AVUI, AL·LÈRGIA, MEDICAMENT, PENICIL·LINA.
- Nivell 2, si el nivell 1 funciona (10): ESQUENA, COLL, FEBRE, MAREIG, VOMITAR, MOLT, POC, FA-DIES, NO-ENTENDRE, GRÀCIES.
- Classe de rebuig: moviments que no són cap signe (tocar-se els cabells, moure's a la cadira).

**Avatar (signa el que diu la infermera)**

- Guió de la demo (8): TU, AL·LÈRGIA, MEDICAMENT, ESPERAR, AQUÍ, ARA, METGE, VENIR.
- Ampliació (12): HOLA, QUÈ, PASSAR, ON, MAL, QUAN, PRENDRE, SEURE, SÍ, NO, GRÀCIES, TRANQUIL.

Punt obert: PENICIL·LINA probablement es lletreja. Opcions: gravar-la com un sol signe tal com la faria una persona signant, o canviar la resposta del guió per una que tingui signe propi.

## 4. Arquitectura

```
PACIENT   càmera → MediaPipe al navegador → punts clau → segmentació per pausa
          → classificador (servidor local) → gloses + confiança
          → Salamandra: gloses → frase en català → text + veu Aina (Matxa)

INFERMERA micròfon (prémer per parlar) → Whisper-3cat → text
          → Salamandra: frase → gloses del vocabulari de l'avatar
          → avatar reprodueix un clip per glossa + text de suport
```

- `web/`: Vite, TypeScript, three.js, MediaPipe Tasks. Captura, eina de gravació, interfície de conversa, avatar.
- `server/`: Python, FastAPI. Classificació, i pont cap a l'API de la hackató (la clau queda a `server/.env`, mai al navegador ni al repositori).
- `ml/`: característiques, entrenament i avaluació.
- `data/`: punts clau gravats. No s'hi guarda vídeo del reconeixement.

Decisions que redueixen risc:

- L'eina de gravació i la demo fan servir el mateix extractor de punts clau. El model veu en directe el mateix que ha vist entrenant.
- Es guarden els punts clau en brut, no les característiques. Es poden recalcular sense tornar a gravar.
- Cada crida a Salamandra té una resposta de reserva per a les quatre frases del guió, per si l'API falla durant la demo.
- Llindar de confiança: per sota, signifiCAT mostra les gloses i pregunta «ho he entès bé?» en lloc de parlar.

## 5. L'avatar no s'entrena: es captura

No hi ha cap model per entrenar. La feina és captura de moviment i adaptació a un esquelet.

1. El moviment de cada signe surt d'un vídeo de diccionari (fonts a PARALLEL.md). Si un signe no hi és o surt malament, una persona de l'equip el grava: tres preses, de cara, bona llum, mans en repòs a l'inici i al final.
2. S'extreuen els punts clau 3D de cos i mans, es tria la millor presa, es retalla al moviment, se suavitza i s'omplen els fotogrames perduts.
3. Es guarda un clip per glossa.
4. El reproductor encadena els clips passant per la postura de repòs, amb interpolació entre signes.

Tres nivells, en aquest ordre:

- **A0, esquelet estilitzat.** Es dibuixen els punts clau directament: cos, braços i mans amb volum. Reprodueix exactament el que s'ha gravat i les mans es llegeixen bé. És la versió garantida i també serveix per revisar les gravacions.
- **A1, personatge humanoide (VRM).** Braços per cinemàtica inversa perquè la mà arribi al lloc correcte del cos, orientació del palmell i flexió de cada dit. És el que més agrada al jurat i el que més pot fallar: els dits i els contactes amb el cos són delicats.
- **A2, celles aixecades a les preguntes.** Només si A1 queda bé.

A les 07.00 h es decideix amb captures si A1 va a la demo. Si no és clarament llegible, es poleix A0.

## 6. Feina de l'equip (no la pot fer Claude)

| Id | Feina | Quan | Durada |
|---|---|---|---|
| H1 | Aconseguir l'adreça i la clau de l'API de la hackató i saber quins models serveix. Desar la clau a `server/.env`. | Ara | 15 min |
| H2 | Tancar la llista de signes i aprendre'ls d'una font fiable (còpia de Wikisign a archive.org, Mira què dic!, diccionari de l'IEC). Demanar als mentors el contacte d'una persona signant. | Ara | 60 min |
| H3 | Preguntar als mentors: LSC-CARE, hora de lliurament, selecció de finalistes, declaració d'ús d'IA. | Ara | 15 min |
| H4 | Gravar el nivell 1 de reconeixement. | Quan T2 estigui llest | 20 min per persona |
| H5 | Gravar els clips de l'avatar (una persona). | Després d'H4 | 30 min |
| H6 | Gravar el nivell 2 de reconeixement. | Després del control de les 23.30 h | 20 min per persona |
| H7 | Mirar les captures de l'avatar i dir si s'entén. | Controls de les 02.30 h i les 07.00 h | 10 min |
| H8 | Tornar a gravar els signes febles amb la càmera i la llum de la sala de presentacions. | Matí | 30 min |
| H9 | Vídeo de reserva, diapositives i tres assajos cronometrats. | 11.00–15.00 h | — |

**Protocol de gravació de reconeixement**

- El mateix portàtil i la mateixa càmera de la demo. Càmera a l'alçada del pit, a 1,2–1,5 m. S'ha de veure de la cintura fins per sobre del cap.
- Cada repetició: mans en repòs, signe, mans en repòs. L'eina marca el ritme i avança sola.
- 20 repeticions per signe i persona, en dues tandes de 10 amb un canvi entre tandes: cadira, llum o roba.
- Variar una mica la velocitat i la posició. No fer totes les repeticions idèntiques.
- 30 repeticions per persona de la classe de rebuig.
- Revisar a l'eina i esborrar les preses dolentes.

Total del nivell 1: 12 signes × 3 persones × 20 = 720 clips, uns 60 minuts de gravació.

## 7. Tasques de Claude

Estat a les 20.00 h: T0, T1 i T2 fetes i provades. L'eina de gravació es pot fer servir (vegeu el README).

| Id | Tasca | Depèn de | Fet quan |
|---|---|---|---|
| T0 | Esquelet del repositori: `web/`, `server/`, `ml/`, arrencada amb una ordre. | — | S'obre la web amb càmera. |
| T1 | Captura: MediaPipe de cos i mans al navegador, amb els punts dibuixats sobre el vídeo. | T0 | Més de 20 fotogrames per segon. |
| T2 | Eina de gravació guiada: llista de signes, compte enrere, repeticions, persona i tanda, revisió i esborrat, taula de progrés. | T1 | H4 es pot fer sense ajuda. |
| T3 | Característiques, classificador i avaluació (deixant fora una tanda i deixant fora una persona), amb matriu de confusió. | Primeres gravacions | Percentatge d'encert per signe. |
| T4 | Reconeixement en directe: segmentació per pausa, llindar de confiança, llista de gloses amb desfer i confirmar. | T3 | Un signe fet a càmera surt com a glossa. |
| T5 | Client de l'API de la hackató: xat, transcripció i veu, amb temps límit i memòria cau. | H1 | Les tres crides responen. |
| T6 | Gloses → frase en català, amb joc de proves. No pot afegir informació clínica que no sigui a les gloses. | T5 | Passa el joc de proves. |
| T7 | Frase → gloses limitades al vocabulari de l'avatar, amb validació de la sortida i joc de proves. | T5 | Passa el joc de proves. |
| T8 | Flux de la infermera: prémer per parlar, transcripció, gloses, cua de l'avatar, text de suport. | T7, T9 | Una frase parlada es veu signada. |
| T9 | Avatar A0: reproductor d'esquelet amb interpolació i postura de repòs. | T1 | Encadena tres clips. |
| T10 | Preparació de clips: triar presa, retallar, suavitzar, omplir buits. | H5 | Un clip net per glossa. |
| T11 | Avatar A1: personatge VRM amb llicència comprovada, braços, palmells i dits. Temps tancat. | T10 | Decisió de les 07.00 h. |
| T12 | Interfície de conversa: dues meitats, text gran, veu de sortida, confirmació. | T4, T8 | El guió es pot fer sense tocar el teclat. |
| T13 | Mode demo: respostes de reserva, mesura de temps de resposta. | T12 | El guió funciona sense xarxa. |
| T14 | Informe d'avaluació amb la xifra per a la presentació. | T3 | Una taula i una figura. |
| T15 | README en català, llicències, declaració d'ús d'IA, diagrama d'arquitectura. | — | Revisat per l'equip. |

Les proves reprodueixen seqüències gravades per tota la cadena, sense càmera. T11 pot anar en una sessió paral·lela quan el format dels clips estigui fixat.

## 8. Calendari

| Franja | Claude | Equip |
|---|---|---|
| 20.00–21.15 | T0, T1, T2 | H1, H2, H3 |
| 21.15–23.30 | T5, T6, T7, T9. T3 quan arribin gravacions. | H4, després H5 |
| **23.30 · control 1** | **10 signes distingits amb les gravacions. Una frase de gloses surt en català.** | |
| 23.30–02.30 | T4, T10, T8 | H6. Torns de descans. |
| **02.30 · control 2** | **Una frase fa el camí sencer en cada direcció, amb l'avatar A0.** | H7 |
| 02.30–07.00 | T11, T12 | Descans per torns |
| **07.00 · control 3** | **Decisió A1 o A0.** | H7 |
| 07.00–11.00 | T13, T14, correccions | H8, guió sencer amb càmera real |
| **11.00 · control 4** | **El guió surt bé tres vegades seguides.** | |
| 11.00–13.00 | T15, correccions | Vídeo de reserva, diapositives |
| 13.00 | Congelació del codi. Només errors que trenquin la demo. | |
| 13.00–16.00 | Suport | Assajos, prova a la sala |

Regles de tall:

- Control 1 fallat: el reconeixement es queda amb els 8 signes del guió del pacient i no es grava el nivell 2.
- Control 2 fallat: no es comença A1.
- Control 4 fallat: es treu tot el que no surt al guió.

## 9. Riscos

| Risc | Resposta |
|---|---|
| L'API de la hackató falla o va lenta | Memòria cau i respostes de reserva per al guió. Vídeo de reserva. |
| Dos signes es confonen | La matriu de confusió ho mostra. Es graven més mostres o es treu un dels dos. |
| Els signes apresos són incorrectes | Validació amb una persona signant (H2). Si no n'hi ha, dir-ho a la presentació. |
| L'avatar humanoide no s'entén | A0 sempre disponible. Text de suport sempre visible. |
| Llum i càmera de la sala | H8 i reentrenament al moment: triga segons. |
| Encaix amb el repte | Tres components de l'Aina Kit, un a cada pas. Explicar-ho a la primera frase. |
