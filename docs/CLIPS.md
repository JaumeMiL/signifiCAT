# PONT · Format dels clips de l'avatar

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

**Eixos:** `x` cap a la dreta de la imatge (l'esquerra del signant), `y` cap avall, `z` allunyant-se de qui mira. Una mà estesa davant del pit té `z` negativa. Per a three.js (y amunt, z cap a qui mira): `(x, -y, -z)`.

**Per posar-ho en un esquelet:** la posició del canell surt de `world.pose` (punts 11 i 12) i l'orientació i la forma de la mà, de `world.right` / `world.left`. Les mans estan en els mateixos eixos que el cos, sense translació. Els ossos del braç són espatlla → colze → canell (punts 7 → 9 → 11 a l'esquerra, 8 → 10 → 12 a la dreta).

**D'on surt:** de `poseWorld` i de les mans en coordenades del món de MediaPipe. La profunditat del cos és una estimació del model, més sorollosa que x i y; les mans són més fiables.

**Exemple:** `assets/clips/commons/AL_LERGIA.json` (dues mans, 46 fotogrames) i `assets/clips/mqdic/TU.json` (una mà).

**Quins clips el porten:** els que a l'índex tenen `world: true`. Ara, els signes del guió de la infermera i tot l'abecedari; la resta s'estan regenerant.

## Al navegador

`web/src/avatar/clips.ts` descodifica el clip (`decodeClip`) i `ClipLibrary` els demana i els desa. `clip.world` porta el bloc 3D ja en metres, o `null`.
