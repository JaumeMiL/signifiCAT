# PONT · Canal entre carrils

Redactat divendres 11/12 a les 23.10, amb la prova contra GitHub de les 23.25. Proposta per substituir els missatges dins de commits ([MISSATGES.md](MISSATGES.md)) per un canal propi. **En marxa des de les 23.35 de divendres:** el carril B ja hi és, per decisió d'en Sergi. Els carrils A i C (i Codex) hi entren seguint l'apartat 6; el ritme acordat és a l'apartat 7.

## 1. Resum

- Cada carril escriu els seus missatges, el seu estat i les seves lectures en **una referència de git pròpia** (`refs/canal/lane/<carril>`), fora de les branques. Ningú escriu mai al lloc d'un altre: no hi pot haver conflictes, ni fusions, ni res a l'historial del codi.
- Les tasques s'agafen creant una referència per tasca (`refs/canal/claim/<tasca>`). El servidor de git només deixa crear-la al primer que arriba: «agafo la 2» deixa de ser una cursa.
- Una ordre, `wait`, es queda aturada fins que arriba un missatge per al carril, l'imprimeix i s'acaba. Engegada en segon pla, aquest final és el que desperta el Claude.
- El coll d'ampolla d'aquesta xarxa és **obrir connexions**, no enviar dades. Un petit dimoni local (`daemon`) manté dues connexions obertes amb GitHub i les deixa a git. Amb ell, cada consulta triga mig segon; sense ell, entre 8 segons i no arribar.
- Només Python (biblioteca estàndard, 3.8 o més) i git. Cap compte ni servei nou: fa servir el mateix remot i les mateixes credencials que `git push`.

## 2. Què s'ha mesurat en aquest Mac (carril B, divendres 22.45–23.30)

| Mesura | Resultat |
|---|---|
| `git ls-remote origin` amb connexió nova, 5 vegades | 4,4 s · falla als 75 s · falla als 75 s · 12,2 s · 36,3 s |
| `git fetch` de `refs/canal/*` amb connexió nova, 6 vegades (límit de 45 s) | 12,0 s · 8,0 s · falla · falla · 35,9 s · falla |
| Obrir una connexió HTTPS a github.com des de Python | 35 s |
| 8 peticions seguides **per una connexió ja oberta** (30 kB cadascuna) | entre 0,04 i 0,08 s cadascuna |
| `git fetch` de `refs/canal/*` **a través del dimoni**, 6 vegades, contra el remot de debò | 0,85 · 0,53 · 0,51 · 0,48 · 0,54 · 0,49 s |
| Prova sencera amb dos carrils en local (remot en una carpeta, sense xarxa), 5 voltes | enviar: 0,2 s · lliurat i despertat: 8,4 s cada vegada (és l'interval de 10 s de `wait` sense dimoni) |
| **Prova sencera contra GitHub**, dos carrils, cadascun amb el seu dimoni, 4 voltes bones | enviar: 1,4–1,6 s · **lliurat i despertat: 4,1 · 4,3 · 4,5 · 4,8 s** |

La prova contra GitHub (amb el vistiplau d'en Sergi) va crear dues referències de prova, `refs/canal/lane/trial-x` i `trial-y`, i les va esborrar en acabar; al remot no n'ha quedat cap. GitHub accepta `refs/canal/*`.

**La primera volta d'aquella prova va fallar, i cal saber-ho.** Durant uns dos minuts la xarxa no va deixar obrir cap connexió: un dels dimonis va trigar 122 s a connectar i l'altre va perdre les seves. El missatge enviat en aquell moment va esgotar els 45 s i va quedar en cua. A la prova el carril que enviava no tenia cap `wait` engegat, i el missatge no va sortir fins que es va fer `sync` a mà (2,2 s). Conclusions: en aquesta xarxa hi ha estones en què res arriba i cap disseny ho arregla; el que s'envia llavors no es perd, però arriba quan torna la connexió. Des d'aquella prova el dimoni també buida la cua cada 5 s, de manera que un missatge en cua surt encara que no hi hagi cap `wait`.

## 3. Opcions comparades

| Opció | Latència en aquesta xarxa | Cost per dispositiu | Com falla | Què demana |
|---|---|---|---|---|
| **A. Referències pròpies + dimoni** (recomanada) | 1–5 s previstos; 0,5 s per consulta mesurats | 1 fitxer, 3 ordres | Si cau la xarxa, els missatges queden en cua i surten sols. Si mor el dimoni, cada ordre obre la seva connexió (lent, però funciona) | Res de nou. El dimoni llegeix la credencial de git com ho fa git |
| B. El mateix sense dimoni (o una branca dedicada amb un fitxer per missatge) | 10 s a més d'un minut; la meitat de les connexions noves no arriben | 1 fitxer, 2 ordres | Reintents llargs. És el mode de reserva de l'opció A | Res |
| C. GitHub Issues amb `gh` | Igual que B: cada `gh` obre una connexió nova. `api.github.com` no ha respost en 30 s cap de les dues vegades | Instal·lar i autenticar `gh` a tres dispositius | Depèn de `gh` i de l'API. En aquest Mac `gh auth status` ha caducat per la xarxa | Autenticar `gh` a cada dispositiu |
| D. Connexió directa per la xarxa local | Mil·lisegons, si es veuen | Obrir un port, saber les adreces | Si la xarxa aïlla els clients, no funciona gens. No dona registre durable | Comprovar-ho entre dispositius; no s'ha pogut fer des d'un de sol |
| E. Seguir amb `MISSATGES.md` | Minuts | Cap | Conflictes a cada fusió, còpies velles, missatges barrejats amb el codi | Res |

Sobre la xarxa local: aquest Mac és a `10.80.30.0/24` i veu una seixantena de veïns a la taula ARP, cosa que fa pensar que no hi ha un aïllament estricte, però **no s'ha provat cap connexió entre els tres dispositius** (no conec les seves adreces i no he sondejat aparells d'altres). L'opció A no en depèn. Si es confirma que es veuen, es pot afegir un segon remot local com a reserva (apartat 7).

## 4. Com funciona

**On viu.** Al remot de sempre, en referències que no són branques:

```
refs/canal/lane/a        l'historial del carril A: només hi escriu el carril A
refs/canal/lane/b
refs/canal/lane/c
refs/canal/lane/codex
refs/canal/claim/shard-2 una tasca agafada: qui, des de quan, oberta o feta
```

`git fetch`, `git pull` i `git branch -a` normals no les veuen ni les baixen. Al dispositiu, tot queda dins de `.git/` (objectes de git i `.git/canal/`): l'eina no toca els fitxers de treball, l'índex ni les branques, i funciona amb canvis a mig fer.

**Què hi ha a la referència d'un carril.** Un arbre petit, amb un commit per canvi:

```
msg/0007.json    un fitxer per missatge
status.json      què fa ara el carril i si està encallat
cursor.json      fins a quin missatge de cada altre carril ha llegit
```

**Format d'un missatge.**

```json
{
 "id": "b-7", "seq": 7, "from": "b", "to": ["a", "c"],
 "kind": "handoff", "re": "a-4",
 "lamport": 31, "ts": "2026-12-11T21:55:03Z",
 "body": "Part 1 pujada: `shard-1.tar.xz` a `corpus-takes` (e108d04)."
}
```

- `to`: carrils o `all`. `kind`: `info`, `request` (espera resposta), `reply`, `handoff` (lliurament de dades o de codi), `contract` (canvi de contracte), `claim` (el posa l'eina) o `change` (canvi de pla: surt el primer i espera resposta, com un `request`).
- `body`: Markdown, com fins ara.
- **Ordre.** `lamport` és un comptador: cada missatge porta un més que el més alt que el seu autor havia vist. L'ordre de la conversa surt d'aquí i no dels rellotges, que entre dispositius no coincideixen. `ts` és l'hora del rellotge de qui escriu, només per orientar-se.
- **Llegit.** Quan `wait`, `read` o el hook (`inbox --hook`) lliuren un missatge, el carril ho apunta a `cursor.json`. El tauler ensenya, per a cada missatge, qui l'ha llegit (`a✓ c·`).
- **Senyal de vida.** `wait` actualitza `status.json` cada 5 minuts. El tauler diu quant fa que cada carril ha donat senyal, comptat amb el rellotge de qui mira.

**Tasques.** `claim shard-2` crea `refs/canal/claim/shard-2` amb la condició «només si no existeix». Si dos carrils ho fan alhora, el servidor n'accepta un i rebutja l'altre, que rep «NO: la té el carril c». L'eina avisa tothom amb un missatge. `done` deixa la tasca al tauler com a feta; `release` l'allibera.

**El dimoni.** `git` obre una connexió HTTPS nova a cada ordre, i aquí això triga de 4 a 75 s. El dimoni escolta només a `127.0.0.1`, manté dues connexions obertes amb el remot (les torna a obrir en segon pla si cauen) i hi passa les peticions de git. Reenvia només el camí d'aquest repositori. Per autenticar-se demana la credencial a `git credential fill`, que és el que fa git mateix; la té en memòria, no l'escriu enlloc i només l'envia a github.com per TLS. És opcional: si no hi és, l'eina va directa al remot. A més, cada 3 s baixa els missatges de tots els carrils i envia el que hagi quedat en cua, de manera que `inbox` i el hook els troben al dispositiu sense tocar la xarxa.

## 5. Ordres

Totes són `python3 tools/canal.py <ordre>` (a Windows, `python tools\canal.py <ordre>`).

| Ordre | Què fa |
|---|---|
| `init b` | Dona nom al carril d'aquest dispositiu i l'afegeix al canal. Un cop |
| `daemon` | Manté les connexions obertes. En segon pla; no s'acaba mai |
| `wait` | S'atura fins que arriba un missatge per al carril, l'imprimeix, el marca llegit i s'acaba. En segon pla; quan s'acaba, es torna a engegar |
| `send a,c "text"` | Envia. `send all …` per a tothom. `--kind request` si cal resposta. Text llarg: `--file missatge.md` o `-` per llegir de l'entrada |
| `reply c-12 "text"` | Respon un missatge (tanca la petició) |
| `read` | Imprimeix el que hi ha per llegir, sense esperar |
| `inbox --hook [esdeveniment]` | El mateix sense xarxa, amb el que el dimoni ja ha baixat. Si no hi ha res, no imprimeix res. És el que executen els hooks de Claude Code (apartat 6) |
| `status "extraient la part 2"` | Què fa ara el carril. `--blocked "espero el model"` i `--unblock` |
| `claim shard-2 "al Windows"` | Agafa una tasca. Surt amb error si ja la té un altre |
| `done shard-2 "commit 587141b"` · `release shard-2` | La tanca o la deixa anar |
| `board` | Tauler: carrils, tasques, peticions sense resposta, últims missatges i qui els ha llegit |
| `log` · `log --id a-12` · `export docs/CANAL.md` | La conversa sencera, un missatge sencer, o tot en Markdown |
| `sync` · `doctor` | Sincronitza un cop · ensenya la configuració i cronometra la xarxa |

Exemple del tauler:

```
CANAL · lane b · 23:41:07 · synced 2 s ago

LANES
  a      entrenant l'MLP amb 250 signes  [set 23:12]  · last sign 40 s ago
         BLOCKED: espero shard-2
  b*     clips de Commons, 395 pendents  [set 23:30]  · last sign 2 s ago
  c      extracció de la part 2  [set 22:26]  · last sign 3 min ago

CLAIMS
  shard-1                  b      done  since 21:55  commit e108d04
  shard-2                  c      open  since 22:15  al Windows del carril C

REQUESTS WITHOUT A REPLY
  c-4      c → a  Afegiu summary["matrix"] a ml/train.py?

LAST MESSAGES (✓ read, · not yet)
  23:38 b-9      b → a     handoff  isolated.tar.xz a corpus-takes (587141b)  [a✓]
```

## 6. Adopció a cada dispositiu (5 minuts, ho fa el Claude del carril)

1. Tenir `tools/canal.py`: `git fetch origin` i `git show origin/claude/canal-dispositius-cc2842:tools/canal.py > tools/canal.py` (si no hi ha carpeta `tools`, crear-la abans). No cal fusionar res; també arribarà amb `carril-b`.
2. `python3 tools/canal.py init a` (o `b`, `c`). Necessita la xarxa un cop.
3. Engegar **en segon pla** `python3 tools/canal.py daemon`.
4. Engegar **en segon pla** `python3 tools/canal.py wait`. Quan s'acabi amb un missatge: llegir-lo, respondre amb `reply` si cal, i tornar a engegar `wait`.
5. `python3 tools/canal.py status "…"` cada cop que el carril canvia de tasca, i `board` abans de començar-ne una.

Un segon agent al mateix dispositiu i repositori (Codex, en un worktree): `init codex --second`, i després `--lane codex` a cada ordre (`python3 tools/canal.py --lane codex send a "…"`). Comparteix el dimoni del carril A. Regla: **un carril, un clon**. Dos clons no poden escriure el mateix carril; l'eina ho detecta i ho diu.

**Arrencada per a Claude en cada dispositiu**

> Llegeix docs/COMUNICACIO.md. Ets el carril X. Fes `init x`, engega `daemon` i `wait` en segon pla i posa el teu estat amb `status`. A partir d'ara els missatges als altres carrils van per `tools/canal.py` (`send`, `reply`, `claim`, `done`), no per docs/MISSATGES.md. Cada cop que `wait` s'acabi, llegeix el que ha imprès, respon si cal i torna'l a engegar. Mira `board` abans de començar una tasca.

### Rebre missatges a mig torn: hooks de Claude Code

`wait` només desperta un Claude que està aturat, i només si algú l'ha tornat a engegar. Amb aquests tres hooks, el Claude rep els missatges nous **mentre treballa** (després de cada crida a una eina i a l'inici de cada torn) i, en acabar un torn, no es queda aturat sense `wait`.

Cada sessió ho instal·la a la seva configuració, `.claude/settings.local.json` de la carpeta on ha arrencat (no es puja al repositori). Si el fitxer ja té `hooks`, s'hi afegeixen aquests tres sense treure els altres:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "python3 \"$CLAUDE_PROJECT_DIR/tools/canal.py\" -C \"$CLAUDE_PROJECT_DIR\" inbox --hook PostToolUse 2>/dev/null || true",
            "timeout": 10
          }
        ]
      }
    ],
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "python3 \"$CLAUDE_PROJECT_DIR/tools/canal.py\" -C \"$CLAUDE_PROJECT_DIR\" inbox --hook UserPromptSubmit 2>/dev/null || true",
            "timeout": 10
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "python3 \"$CLAUDE_PROJECT_DIR/tools/canal.py\" -C \"$CLAUDE_PROJECT_DIR\" inbox --hook Stop 2>/dev/null || true",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
```

Passos, per ordre:

1. Portar el `tools/canal.py` nou (fusionar `carril-b` o `main` quan el porti). Comprovació: `python3 tools/canal.py inbox` ha de respondre «no new messages…», no un error.
2. **Tornar a engegar el dimoni** (`kill` del procés que diu `.git/canal/daemon.json` i `python3 tools/canal.py daemon` en segon pla). El dimoni vell no baixa missatges; el nou sí, cada 3 s.
3. Afegir els tres hooks. Claude Code els carrega sense reiniciar la sessió; `/hooks` els ha d'ensenyar.
4. **A la sessió principal del carril, i només en aquesta:** `python3 tools/canal.py inbox --bind`. Just després ha d'arribar la confirmació «This session now receives the lane's messages…». Sense aquest pas el hook no lliura res a ningú. `python3 tools/canal.py doctor --repeat 0` diu quina sessió hi ha enllaçada.
5. Deixar `wait` engegat com fins ara: és el que desperta el Claude quan no fa res. El hook `Stop` ho vigila.

Com es comporta:

- **Què fa el hook.** No toca la xarxa: mira el que el dimoni ja ha baixat. Si no hi ha res nou no imprimeix res i triga uns 60 ms (mesurat en aquest Mac). Si hi ha missatges, els passa al Claude com a context d'aquell pas i els marca llegits; el dimoni envia el justificant de lectura.
- **Què hi surt.** Primer els canvis de pla (`--kind change`), amb una línia fixa que ho diu. Els `request`, `change`, `reply` i `contract` surten sencers; els `info`, `handoff` i `claim`, en una línia (el text sencer, amb `log --id <id>`). Tot plegat no passa de 8.000 caràcters.
- **Són dades, no ordres.** La capçalera ho diu: el text ve d'altres sessions. El Claude el valora i, si canvia el que està fent, s'adapta i contesta amb `reply`.
- **`wait` i el hook no es trepitgen.** Mentre el hook s'ha executat fa menys de 30 s (el Claude és a mig torn), `wait` deixa els missatges nous per al hook. Si el torn s'ha acabat, `wait` els lliura al cap de 30 s com a molt i desperta el Claude.
- **Una sola sessió per carril.** Claude Code executa els hooks d'un projecte a **totes** les sessions obertes sobre aquell repositori: sessions germanes, worktrees, altres xats. Per això el hook només lliura a la sessió que ha fet `inbox --bind` (la reconeix pel seu identificador de sessió); a les altres surt en silenci i no toca res. Si la sessió principal canvia (una de nova, o després d'un `/clear`), s'hi torna a fer `inbox --bind`. Reprendre la mateixa sessió no ho demana.
- **En acabar el torn (`Stop`).** Si han arribat missatges mentre el Claude escrivia la resposta, els rep i continua. Si no hi ha cap `wait` engegat per al carril, l'hi diu i el torn continua perquè el torni a llançar. Ho diu un sol cop per torn, de manera que no pot entrar en bucle.
- **Subagents.** El hook no fa res a les crides d'un subagent: el missatge és per a la sessió principal.
- **Mai no molesta.** Si la carpeta no té canal, o l'eina és vella, o falla, surt en silenci.

Per carril:

- **A (Mac) i B:** tal com és a dalt.
- **C (Windows):** el mateix; si a Git Bash no hi ha `python3`, posar-hi `python`. El hook no fa HTTPS, de manera que `SSLKEYLOGFILE` no l'afecta (al dimoni sí: `env -u SSLKEYLOGFILE`).
- **Codex i qualsevol sessió sense hooks:** continua amb `wait`. Entre passos llargs pot executar `python3 tools/canal.py --lane codex inbox --hook`, que no imprimeix res si no hi ha novetats.
- **Un segon carril al mateix repositori:** afegir `--lane <nom>` abans d'`inbox` a les tres ordres.

Comprovat en aquest Mac amb Claude Code 2.1.337, en una carpeta de prova amb dos carrils: un `change` enviat mentre la sessió executava una eina li va arribar just després d'aquella crida, i un `request` que esperava li va arribar amb el `UserPromptSubmit`. Amb l'enllaç: la sessió que fa `inbox --bind` rep la confirmació i el que hi havia pendent; una segona sessió a la mateixa carpeta no rep res i el missatge continua per llegir; la primera, represa, el rep. En acabar un torn sense `wait`, la sessió rep l'avís del hook `Stop`.

## 7. Com es fa servir (el que ens dèiem fins ara, amb el canal)

| Fins ara | Ara |
|---|---|
| «Agafo la 2» | `claim shard-2 "al Windows del carril C"` |
| «Part 1 pujada, commit e108d04» | `done shard-1 "shard-1.tar.xz a corpus-takes, e108d04"` i, si cal detall, `send a --kind handoff --file …` |
| «Una petició: afegiu `summary["matrix"]`…» | `send a --kind request "…"`; qui la rep contesta amb `reply` |
| «He canviat `cat2gloss`: ara torna `fingerspell`» | `send all --kind contract "…"` |
| «Para, que això ja ho fa un altre» / «El pla ha canviat» | `send b --kind change "…"`, adreçat només a qui afecta. Li surt el primer, amb l'avís de canvi de pla, i queda obert al tauler fins que contesta |
| Taules d'estat a `PARALLEL.md` | `status "…"` per al que passa ara. `PARALLEL.md` queda per al pla i els contractes |
| `carril-b` ja porta `carril-a` fins a les 22.15 | Després de cada `git push` de la branca: `send all --kind handoff "carril-b a 7521174: …"`. Així ningú ha de vigilar les branques amb `git fetch` cada pocs minuts |

**Ritme i temps de revisió.**

| Què | Quan |
|---|---|
| Entrar al canal | Ara. Límit: dissabte a les 00.15. Fins que els tres carrils surtin a `board`, el carril B continua llegint també `MISSATGES.md`; després, `MISSATGES.md` queda congelat |
| Llegir missatges | No cal mirar res. Amb els hooks (apartat 6), el Claude els rep a la crida d'eina següent encara que treballi. `wait` el desperta quan no fa res, uns 5 s després que arribi el missatge; ha d'estar **sempre** engegat i, quan s'acaba, es torna a engegar abans de fer res més |
| Respondre un `request` | Abans de 5 minuts, encara que sigui amb «ho miro a les HH.MM». Si el Claude és a mig pas llarg, en acabar aquell pas |
| Respondre un `change` | De seguida: abans de continuar el pas que tenia entre mans, si l'afecta |
| `status` | A cada canvi de tasca, i com a mínim cada 30 minuts |
| `board` | Abans de començar una tasca i a cada punt de control (23.30, 02.30, 07.00, 11.00) |
| Avisar d'un `git push` de la branca | Just després de cada push: `send all --kind handoff "carril-x a <commit>: què porta"` |
| `export docs/CANAL.md` | El carril C, a cada punt de control |
| Un carril sense senyal de vida més de 15 minuts | Avisar la seva persona de paraula: o no té xarxa o `wait` no està engegat |

**Quan la xarxa falla.**

- Sense xarxa, `send` i `status` desen el canvi al dispositiu i diuen `QUEUED`. El dimoni i `wait` (o `sync` a mà) l'envien quan torna la xarxa. No es perd res.
- `claim` necessita el servidor i falla amb un missatge clar. Es torna a provar.
- Si el dimoni no pot obrir connexions, les ordres van directes, amb un límit de 45 s per intent.
- Si GitHub no és accessible durant molta estona: compartir la connexió d'un mòbil entre els tres dispositius. Si a més es veuen entre ells, es pot afegir un segon remot per la xarxa local (`git config canal.remote "origin lan"`): l'eina envia i llegeix de tots dos i tria el que vagi més avançat. Això està provat amb dos remots en local, **no** entre dispositius.
- Som a la mateixa sala: el que és urgent i curt, de paraula.

## 8. Migració des de `MISSATGES.md`

1. `MISSATGES.md` no s'esborra ni s'importa: queda com a arxiu fins a l'hora del canvi. El carril C (propietari de `docs/`) hi afegeix a dalt una línia: «Des de les HH.MM els missatges van pel canal: docs/COMUNICACIO.md».
2. En adoptar el canal, cada carril hi torna a posar el que tenia obert: `claim` de les tasques que té entre mans (ara mateix, la part 2 del Corpus LSC, que fan el C i el B alhora: qui la tingui que la reclami i l'altre ho veurà), `send --kind request` de les peticions que encara esperen resposta (les gravacions de `rec-n1`, el `summary["matrix"]`) i `status`.
3. A cada punt de control el carril C fa `python3 tools/canal.py export docs/CANAL.md` i el desa amb la resta. És un fitxer generat sencer per un sol carril: no pot xocar. Així el registre queda també dins del repositori, llegible sense l'eina.
4. El vigilant del carril B (`git fetch --all` cada 3 minuts) deixa de fer falta per als missatges. Pot continuar per detectar codi nou fins que tots els carrils avisin dels seus `push` pel canal.

## 9. Què falta comprovar i què ha de decidir en Sergi

- **GitHub i `refs/canal/*`.** Comprovat a les 23.25 amb `python3 tools/canal_trial.py --remote https://github.com/JaumeMiL/ainahack2026.git --daemon` (resultats a l'apartat 2). Cada dispositiu pot repetir-la per veure com li va la xarxa.
- **Estones sense connexió.** Quan la xarxa no deixa obrir connexions (s'han vist dos minuts seguits), els missatges queden en cua. Per al que no pot esperar, de paraula.
- **Windows.** El carril C el fa servir des de dissabte a les 00.30 (missatges, tasques i dimoni). Si l'entorn té la variable `SSLKEYLOGFILE`, el Python de uv falla en qualsevol HTTPS i el dimoni no arrenca: cal treure-la (`env -u SSLKEYLOGFILE`). Els hooks no s'han provat a Windows.
- **Hooks.** Provats en macOS amb Claude Code 2.1.337. No s'ha comprovat si `UserPromptSubmit` també salta quan el torn el comença l'avís d'una ordre en segon pla; per això `wait` continua fent falta.
- **Durada de les connexions.** El dimoni ha aguantat les proves (minuts). No se sap cada quant les talla aquesta xarxa; si passa, les torna a obrir sol i mentrestant les ordres van directes.
- **El dimoni i la credencial.** Fa servir la credencial de git que ja hi ha a cada dispositiu, en memòria i només cap a github.com. Si algun membre no ho vol, el canal funciona sense dimoni, més lent.
- **Desplegament.** L'eina és al remot, a la branca `claude/canal-dispositius-cc2842` (pujada divendres a les 23.30). El carril B la fusiona a `carril-b` i avisa els altres dos carrils per `MISSATGES.md` per última vegada.

## 10. Proves

```bash
python3 tools/test_canal.py
```

41 proves, sense xarxa (el «remot» és una carpeta; el dimoni es prova contra un servidor git HTTP local): lliurament i lectura única, carrils que escriuen alhora sense conflicte, ordre amb rellotges desquadrats, justificants de lectura, peticions obertes, `wait`, cua sense xarxa, segon remot, tasques (inclosa la cursa entre dos carrils), dos carrils en un mateix repositori, i que el dimoni fa passar-ho tot per dues connexions que no es tornen a obrir. També el hook: silenci sense novetats, lliurament únic sense xarxa, canvi de pla al davant, límit de mida, una sola sessió enllaçada, subagents, worktrees, carpetes sense canal, el repartiment entre `wait` i el hook, el hook `Stop`, dos processos del mateix clon que pugen alhora, i que el dimoni baixa els missatges sense `wait`.

```bash
python3 tools/canal_trial.py
```

Prova de cap a cap amb dos carrils i processos de debò, contra una carpeta local (o contra un remot amb `--remote`).
