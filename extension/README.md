# signifiCAT · Signes al vídeo

Extensió de Chrome per veure l’avatar de signifiCAT al costat d’un vídeo de YouTube, TikTok o 3Cat.

## Instal·lació local

1. Engega el servidor signifiCAT a `http://127.0.0.1:8000`. L’extensió hi consulta els clips i hi envia les peticions de traducció.
2. Des de l’arrel del repositori, executa les ordres següents.

   ```sh
   npm ci --prefix web
   node extension/build.mjs
   ```

3. Obre `chrome://extensions`, activa **Mode de desenvolupador** i prem **Carrega l’extensió desempaquetada**. Tria `extension/dist`.
4. Obre un vídeo en català, prem signifiCAT a la barra d’extensions i tria **Inicia signifiCAT**. El mateix menú permet aturar-lo, canviar la velocitat i triar entre l’avatar 3D i el 2D. La velocitat automàtica d’**En directe** no passa d’1,25×. Si hi ha massa frases a la cua, signifiCAT salta fragments complets i ho indica al panell.
5. Arrossega la capçalera per moure el panell o la nansa inferior per canviar-ne la mida. La finestra mostra el text i les gloses a mesura que l’avatar ho diu en llengua de signes. El botó **Pausa per interpretar** atura el vídeo mentre l’avatar ho diu en llengua de signes i el reprèn quan acaba. En aquest mode, la velocitat automàtica és 1×.

## Subtítols i àudio

signifiCAT comença llegint la pista de subtítols del vídeo o els subtítols que el reproductor mostra en pantalla. Si YouTube ofereix el botó de subtítols, signifiCAT els activa. A 3Cat selecciona **Català (SPS)** quan els subtítols estan desactivats i la pista catalana és disponible. En tancar el panell, signifiCAT desfà la selecció si l’ha feta i encara és activa.

En mode **Automàtica**, signifiCAT dona prioritat als subtítols que contenen text. Si el vídeo està en marxa i no apareix text, passa a capturar l’àudio de la pestanya, fins i tot si el reproductor anuncia una pista buida. També pots triar **Àudio del vídeo** al menú **Font**. L’àudio es continua sentint i el panell indica quan signifiCAT escolta.

El servidor signifiCAT transcriu l’àudio amb Whisper Large v3 català d’AINA Kit i fa la traducció a gloses amb ALIA. La clau de la hackató ha d’estar configurada al servidor a `server/.env` com a `AINA_API_KEY`; cal engegar el servidor amb AINA actiu. En mode 3D, el primer fragment pot començar en 2D mentre Chrome prepara el model i les textures.

Requereix Chrome 116 o posterior. El resultat depèn del tipus de subtítols, del temps de resposta del servidor i de quant triga l’avatar a carregar els primers clips.

## Text seleccionat

Selecciona un text de qualsevol pàgina, fes clic amb el botó dret i tria **Interpreta en LSC**. Mentre l’intèrpret ho diu en llengua de signes, la pàgina marca la frase que s’està dient amb un fons groc molt suau i, a sobre, la paraula del signe que fa l’avatar en aquell moment; quan acaba, les marques desapareixen. Només passa amb el text seleccionat, mai amb els vídeos. Les marques es pinten amb la CSS Custom Highlight API, sense tocar cap element de la pàgina. Un signe que no correspon a cap paraula de la frase no en marca cap (es veu només la frase).

## Proves

```sh
node --test extension/test/*.test.mjs
node extension/build.mjs
node extension/test/selection.mjs   # text seleccionat: marca cada paraula i ho neteja al final (Chromium sense finestra)
```

El build reutilitza l’avatar 3D de signifiCAT i en copia el model Rocketbox i la llicència MIT. El panell mostra els crèdits dels clips durant la reproducció.
