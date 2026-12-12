# Tasques (repartiment actual, 12/12 a les 00.40)

Cada tasca té **un sol responsable**: ningú no fa la feina d'un altre ni toca els seus fitxers.
Quan acabeu una tasca: commit + push, `canal.py send all --kind handoff` amb el SHA i `status` nou. **Pengeu sovint** (com a mínim cada 20–30 min). `main` el fusiona A després de cada ronda.

| # | Tasca | Responsable | Estat |
|---|---|---|---|
| T2a | Avatar: aspecte el més real possible | **A** | En curs (noia, jaqueta i logo, pell, ombres, velocitat fets) |
| T2c | Avatar: precisió del moviment 3D (cap, mà a la cara i al pit) | **B** | En curs (mà a la cara i cap fets; falta orientació de la mà) |
| T4 | L'àudio de la Conversa | **C** | En curs (prova de veu en directe feta) |
| T5 | Extensió de Chrome per a YouTube i TikTok | **Codex** | Fet, a `main` |
| T6 | Web de producte (portada, tauler) a GitHub Pages | **Codex** | Publicant |
| T1 | Disseny dins l'app (Conversa i pantalles de `web/src`), general | **C** | Després de T4 |
| T3a | Reconeixement signes → glosses: entrenar amb el Corpus i donar top-1/top-5 | **B** | Després de T2c |
| T3 | Bilateral a la Conversa: càmera → T3a → frase catalana → veu | **A** | Al final, sobre T3a |

**Fitxers per carril.**
- **A:** `web/src/avatar3d/rig.ts`, `index.ts`, `mouth.ts`, `face.ts`, `styles.css`, `web/public/avatar3d/**`.
- **B:** `web/src/avatar3d/targets.ts`, `retarget.ts`, `reach.ts`, `web/src/avatar/**`, `ml/**`.
- **C:** `web/src/conversation/**`, `web/src/styles.css`, `web/src/main.ts`, el servidor de veu i llengua.
- **Codex:** `extension/**`, `site/**`, `.github/workflows/pages.yml`.

**Identitat compartida** (portada de `site/` i portada de l'app): el nom és signifiCAT. El logotip conserva els seus colors originals i les interfícies fan servir tons neutres i càlids. Mana `site/` (Codex), i C n'adopta la paleta i la frase.

Les seccions de sota són el detall original de les 23.25. T2b (Codex) ha quedat substituïda per T2c (B).

---|---|---|---|
| T4 | L'àudio no funciona | **C** | ARA, primera |
| T2a | Avatar: aspecte el més real possible | **A** | ARA, primera |
| T2b | Avatar: moviment precís i natural | **Codex** | ARA, primera |
| T1 | Disseny web i funcions generals (no només mèdic) | **C** | Després de T4 |
| T5 | Extensió de Chrome per traduir YouTube i TikTok en temps real | **Codex** | Després de T2b |
| T3 | Bilateral (signes → veu) | **A** | Al final, quan la resta funcioni |

---

## Carril C (ordinador C)

### T4 · L'àudio no funciona (PRIMERA)
- **Objectiu:** a la Conversa, prémer el micro, parlar en català i que surti el text transcrit i l'avatar signant. Ha de funcionar a Chrome i a Safari en un Mac, la primera vegada i també les següents.
- **Mireu:** el permís del micro, el format que grava `MediaRecorder` (Safari fa mp4/aac i Chrome webm/opus) i si el servidor l'accepta. També la clau o l'endpoint de transcripció (`server/.env`), els errors a la consola i al servidor, i que el micro s'alliberi en acabar.
- **Fitxers vostres:** `web/src/conversation/**` i la part de transcripció del servidor.
- **Fet quan:**
  - tres frases dites de viva veu acaben a l'avatar, a Chrome i a Safari;
  - si falla, la pantalla diu per què (sense permís, sense xarxa, no s'ha entès res) i no es queda penjada;
  - hi ha una prova que envia un àudio d'exemple al servidor i en comprova el text.

### T1 · Disseny web i funcions generals (DESPRÉS DE T4)
- **Objectiu:** que la web sembli un producte per a tothom, no una eina d'hospital.
  - Portada clara: què és signifiCAT i dos botons, «Parla → Signes» i «Signes → Veu» (el segon, «aviat», fins a T3).
  - Textos generals, sense referències mèdiques.
  - L'avatar 3D (`createAvatar3d`) en gran i amb la frase a sota.
  - Control de velocitat del signat (0,7×, 1× i 1,3×).
  - Historial de les últimes frases.
  - Que es vegi bé en un mòbil.
- **Fitxers vostres:** `web/src/styles.css`, `web/src/main.ts` (rutes), `web/src/conversation/**` i `web/src/ui/**`.
- **No toqueu:** `web/src/avatar3d/**` (és d'A i del Codex). Si necessiteu alguna cosa de l'avatar, demaneu-la a `MISSATGES.md`.
- **Fet quan:** una persona que no ens coneix entén què fa la web en 5 segons i pot traduir una frase sense ajuda; `make e2e` passa.

---

## Codex

### T2b · Moviment de l'avatar precís i natural (PRIMERA, ja en marxa)
- **Fitxers vostres:** `web/src/avatar3d/targets.ts` i `retarget.ts` (+ proves).
- **Feina:**
  1. Fer servir la profunditat real dels clips v3 quan hi és.
  2. Palmell estable, que no s'inverteixi quan la mà està de cantell.
  3. Dits que només es dobleguin cap al palmell.
  4. Que les mans no travessin el cos ni el cap.
  5. Un filtre lleuger de soroll (`rig.ts` ja fa el suavitzat amortit).
- **Fet quan:** TU, AL·LÈRGIA, ESPERAR, AQUÍ, D'ACORD i les lletres A, B, C i V es veuen bé a `#/avatar3d` i coincideixen amb el vídeo original.

### T5 · Extensió de Chrome per a YouTube i TikTok (DESPRÉS DE T2b)
- **Objectiu:** en un vídeo de YouTube o TikTok, una finestreta amb l'avatar que signa el que es diu, gairebé en temps real.
- **Com:** una carpeta nova `extension/` (Manifest V3) que reutilitzi el codi de la web.
  - Primer, els subtítols del vídeo quan n'hi hagi (el text de les pistes de YouTube).
  - Si no n'hi ha, l'àudio de la pestanya amb `chrome.tabCapture`, enviat a la transcripció del servidor.
  - Després, `/api/translate` (o `cat2gloss`) i l'avatar 3D en una finestra flotant que es pot moure.
- **Fitxers vostres:** només `extension/**` i, si cal, un script de build propi. No toqueu la web ni el servidor; si necessiteu un endpoint nou, demaneu-lo.
- **Fet quan:** amb el servidor engegat, un vídeo de YouTube en català amb subtítols fa signar l'avatar amb menys de 3 s de retard, i hi ha un README de com instal·lar-la («Carrega l'extensió desempaquetada»).

---

## Carril A (jo)

### T2a · Aspecte de l'avatar, el més real possible (PRIMERA)
- **Fitxers meus:** `web/src/avatar3d/rig.ts`, `index.ts`, `mouth.ts`, `face.ts`, `styles.css` i `web/public/avatar3d/**`.
- **Feina:**
  - Pell amb dispersió subsuperficial.
  - Ombres suaus.
  - Ulls amb brillantor i mirada que segueix les mans.
  - Cabell i pestanyes.
  - Enquadrament i càmera com un intèrpret de la tele.
  - Expressió de la cara segons la frase.
  - 60 fps en un portàtil.
- **Fet quan:** al costat d'una foto d'un intèrpret real, la diferència és la mínima que permet un model 3D al navegador.

### T3 · Bilateral, signes → veu (AL FINAL)
- Reprendre el reconeixement (MLP + Corpus LSC) quan T1, T2 i T4 estiguin fets.
