# signifiCAT · Format dels clips de l'avatar

Un clip és un signe (o una lletra) tret d'un vídeo: només el tros on les mans signen, sense la pujada des del repòs ni la baixada. El genera `ml/clips.py` i el serveix `GET /api/clips/<font>/<ID>`. La llista és a `GET /api/clips`.

## Índex: `GET /api/clips`

| Camp | Què és |
|---|---|
| `clips` | Llista de `{id, label, ref, durationMs, world?}`. `ref` és `font/ID`. `world: true` vol dir que el clip porta el bloc 3D |
| `lookup` | Paraula en majúscules, sense accents ni puntuació → `ref`. `AL·LÈRGIA` es busca com `ALLERGIA` |
| `letters` | Lletra → `ref` de la seva configuració de l'alfabet dactilològic |

## Versió 2 (avatar 2D)

Coordenades en **unitats de cos**: origen al punt mitjà entre les espatlles, una unitat = l'amplada d'espatlles, `y` cap avall. Enters en mil·lèsimes (`scale` = 1000). 25 fotogrames per segon.

| Camp | Què és |
|---|---|
| `count`, `fps`, `durationMs` | Fotogrames, ritme i durada |
| `hands` | `"right"` o `"both"`. Els signes d'una mà van sempre a la dreta del signant (`mirrored` diu si s'ha girat) |
| `pose` | `count` × 13 punts × (x, y): nas, ull esq., ull dret, orella esq., orella dreta, boca esq., boca dreta, espatlla esq., espatlla dreta, colze esq., colze dret, canell esq., canell dret |
| `right`, `left` | `count` × 21 punts × (x, y, z), els 21 punts de mà de MediaPipe. `left` és `null` si el braç esquerre reposa |
| `hold` | `[primer, últim]` fotograma del tram on la mà és més lluny del repòs |
| `still`, `steady` | Si la mà s'hi està quieta, i el tram més net per ensenyar una configuració |

Esquerra i dreta són sempre les del signant: la seva dreta surt a l'esquerra de la imatge.

## Versió 3: bloc `world` (avatar 3D)

La versió 3 és la 2 **més** un bloc opcional `world`. El camp `v` continua sent 2 i res de la versió 2 canvia, així que l'avatar 2D i qualsevol lector antic segueixen funcionant. Mateixos fotogrames que les pistes 2D: el fotograma `i` de `world` és el fotograma `i` de `pose`.

| Camp | Què és |
|---|---|
| `world.v` | 3 |
| `world.scale` | 1000: els valors són **mil·límetres** reals |
| `world.pose` | `count` × 15 punts × (x, y, z): els 13 de la versió 2 en el mateix ordre, i després maluc esquerre i maluc dret. Origen al punt mitjà entre les espatlles |
| `world.right`, `world.left` | `count` × 21 punts × (x, y, z), **mesurats des del canell d'aquella mà** (el punt 0 és sempre 0, 0, 0). `left` és `null` si el braç esquerre reposa |
| `world.yaw` | Graus que el signant del vídeo estava girat. **Ja s'han tret**: les espatlles queden de cara |
| `world.arms` | `"picture"`: els braços estan refets a partir de la imatge (vegeu a sota). Tots els clips d'ara el porten |

**Eixos:** `x` cap a la dreta de la imatge (l'esquerra del signant), `y` cap avall, `z` allunyant-se de qui mira. Una mà estesa davant del pit té `z` negativa. Per a three.js (y amunt, z cap a qui mira): `(x, -y, -z)`.

**Per posar-ho en un esquelet:** la posició del canell surt de `world.pose` (punts 11 i 12) i l'orientació i la forma de la mà, de `world.right` / `world.left`. Les mans estan en els mateixos eixos que el cos, sense translació. Els ossos del braç són espatlla → colze → canell (punts 7 → 9 → 11 a l'esquerra, 8 → 10 → 12 a la dreta).

**D'on surt:** de `poseWorld` i de les mans en coordenades del món de MediaPipe. La profunditat del cos és una estimació del model, més sorollosa que x i y; les mans són més fiables.

**Exemple:** `assets/clips/commons/AL_LERGIA.json` (dues mans, 46 fotogrames) i `assets/clips/mqdic/TU.json` (una mà).

**Quins clips el porten:** tots els de l'índex (`world: true`), 3.797 signes.

**D'on surt cada cosa (`arms: "picture"`).** El model 3D de MediaPipe dibuixa els braços curts i sempre estirats endavant: un dit que toca la boca quedava 20 cm davant de la cara. Per això el bloc es refà així:

- **x i y** de tots els punts del cos (tret dels malucs) són els de les pistes 2D, que són precises, passats a metres.
- **z de cap i espatlles** és la del model 3D.
- **z de colze i canell** surt de la llargada dels ossos: braç = 0,92 i avantbraç = 0,86 amples d'espatlla. Un os que es veu més curt del que és s'inclina cap a la càmera o enrere; el model 3D només decideix cap a on. Així **els ossos tenen sempre la mateixa llargada** (±2 cm).
- **Contacte:** una mà que es veu sobre el cap, o fins a 2 cm del seu contorn, queda tocant-lo. Cap punt de la mà entra dins del cap ni del pit (el pit és a 0,2 amples d'espatlla davant de la línia de les espatlles).
- La profunditat del canell no canvia més de 5 cm per fotograma ni passa de 5 cm darrere de l'espatlla.
- **Les mans** (21 punts des del canell) són les del model 3D de mans, sense tocar.

El codi és `_ground_world` a `ml/clips.py`; `ml/ground_clips.py` l'aplica als clips ja fets sense tornar a mirar els vídeos. Límit conegut: quan una mà es veu sobre el pit no se sap si el toca (JO, MEU) o si és a l'espai neutre; es deixa on diu la llargada dels ossos.

## Al navegador

`web/src/avatar/clips.ts` descodifica el clip (`decodeClip`) i `ClipLibrary` els demana i els desa. `clip.world` porta el bloc 3D ja en metres, o `null`.

### Un altre dibuix per al mateix avatar: `createAvatarWith`

El reproductor no depèn de com es dibuixa la figura. `createAvatarWith(container, makeRenderer)` (a `web/src/avatar/index.ts`) torna un `AvatarPlayer` del contracte i fa tota la feina comuna: tria el clip de cada glossa, encadena els signes sense tornar al repòs, lletreja el que no té signe, posa `data-avatar` i `data-token` al contenidor i escriu el crèdit dels vídeos. El dibuix el posa qui el crida:

```ts
import { createAvatarWith, type AvatarRenderer } from '../avatar';

const renderer: AvatarRenderer = {
  element,                 // el canvas; el reproductor l'afegeix al contenidor
  ready,                   // Promise<void>: play() l'espera (el model 3D triga a carregar)
  draw(pose) { /* pose.world: la postura en 3D d'aquest instant */ },
  resize(width, height) { /* l'element ha canviat de mida, en píxels CSS */ },
  destroy() { /* allibera el que calgui */ },
};

export const createAvatar3d = (container: HTMLElement) => createAvatarWith(container, renderer);
```

Mentre `ready` no es resol, el contenidor porta `data-avatar="loading"`; si falla, `"error"`, i qui el crida pot tornar al 2D.

`draw(pose)` es crida a cada fotograma mentre es signa, i un cop en repòs. `pose.world` (tipus `PoseWorld`, a `pose.ts`) porta, en metres i amb els eixos d'aquest document:

- `body`: 15 punts × (x, y, z), en l'ordre de `BODY` i després els malucs (`WORLD_HIPS`);
- `right`, `left`: 21 punts × (x, y, z) des del canell de cada mà. Sempre hi són totes dues: el braç que no signa penja en repòs.

També hi és a les transicions i en repòs (`restPose().world`). Només falta (`undefined`) si algun clip de la frase encara no porta el bloc 3D; llavors el dibuix pot mantenir l'última postura. A les transicions els punts van en línia recta d'una postura a l'altra: qui els converteixi en rotacions d'ossos ha de mantenir la llargada dels ossos.

### La mà en 3D gira com una mà (`web/src/avatar/steady.ts`)

Una figura amb ossos segueix com està girada la mà, i els 21 punts només ho diuen a través de tres. Dues coses la feien girar de cop (fins a 148° en un fotograma de pantalla):

- un fotograma on el seguidor llegeix el palmell al revés: `steadyHand` (a `decodeClip`) el descarta, uniformitza el gir sobre un cinquè de segon i el limita a 900°/s, sense tocar la forma de la mà ni els dits;
- anar d'un signe al següent punt per punt en línia recta, que aixafa una mà que es gira: `blendHand3d` (a `blendPose` i `sampleClip`) barreja la forma dins del marc de la mà i el gir a part, com ja feia el 2D.

Mesurat en sis frases: el pitjor gir per fotograma passa de 99-148° a 12-21°, i el gir mitjà es redueix a la meitat. Els fitxers dels clips no canvien: es fa en llegir-los.

### Per a una figura amb altres proporcions: `handAnchor` i `headTurn`

`web/src/avatar/anchor.ts`. Amb direccions d'os i prou, una figura que no té les proporcions del signant deixa la mà fora de la cara en els signes que la toquen.

- `handAnchor(pose.world, 'right' | 'left')` → `{ head, offset }`. `head` va de 0 a 1: com de prop del cap és la mà (1 fins a 6 cm, 0 a partir de 25). La franja és ampla a propòsit: una signant decanta i desplaça el cap cap a la mà i la figura només el gira, de manera que a prop del cap el que compta és on és la mà respecte del nas. `offset` és el canell mesurat des de la punta del nas, en amples d'espatlla i amb els eixos de `world`. Amb `head > 0`, el canell de la figura ha d'anar a `nas + offset × ample d'espatlles de la figura`, barrejat amb `head`.
- `headTurn(pose.world)` → `{ yaw, pitch, roll }` en radians, respecte del cos. `yaw` positiu: la cara gira cap a l'esquerra del signant (dreta de la imatge). `pitch` positiu: mira avall (un cap dret dona uns 0,2). `roll` positiu: el cap s'inclina cap a l'espatlla esquerra del signant.

