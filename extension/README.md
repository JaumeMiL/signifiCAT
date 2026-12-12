# PONT · Signes al vídeo

Extensió de Chrome per veure l’avatar de PONT al costat d’un vídeo de YouTube o TikTok.

## Instal·lació local

1. Engega el servidor PONT a `http://127.0.0.1:8000`. L’extensió hi consulta els clips i hi envia les peticions de traducció.
2. Des de l’arrel del repositori, executa les ordres següents.

   ```sh
   npm ci --prefix web
   node extension/build.mjs
   ```

3. Obre `chrome://extensions`, activa **Mode de desenvolupador** i prem **Carrega l’extensió desempaquetada**. Tria `extension/dist`.
4. Obre un vídeo en català, prem PONT a la barra d’extensions i tria **Inicia PONT**. El mateix menú permet aturar-lo, canviar la velocitat i triar entre l’avatar 3D i el 2D. La velocitat automàtica s’ajusta al ritme del vídeo i a la llargada de la frase.
5. Arrossega la capçalera per moure el panell o la nansa inferior per canviar-ne la mida. La finestra mostra el text i les gloses a mesura que l’avatar signa.

## Subtítols i àudio

PONT comença llegint la pista de subtítols del vídeo o els subtítols que el reproductor mostra en pantalla. Si YouTube ofereix el botó de subtítols, PONT els activa i els torna a deixar com estaven quan tanca el panell.

En mode **Automàtica**, PONT dona prioritat als subtítols que contenen text. Si el vídeo està en marxa i no apareix text, passa a capturar l’àudio de la pestanya, fins i tot si el reproductor anuncia una pista buida. També pots triar **Àudio del vídeo** al menú **Font**. L’àudio es continua sentint i el panell indica quan PONT escolta.

El servidor PONT transcriu l’àudio amb Whisper Large v3 català d’AINA Kit i fa la traducció a gloses amb ALIA. La clau de la hackató ha d’estar configurada al servidor a `server/.env` com a `AINA_API_KEY`; cal engegar el servidor amb AINA actiu. En mode 3D, el primer fragment pot començar en 2D mentre Chrome prepara el model i les textures.

Requereix Chrome 116 o posterior. El resultat depèn del tipus de subtítols, del temps de resposta del servidor i de quant triga l’avatar a carregar els primers clips.

## Proves

```sh
node --test extension/test/*.test.mjs
node extension/build.mjs
```

El build reutilitza l’avatar 3D de PONT i en copia el model Rocketbox i la llicència MIT. El panell mostra els crèdits dels clips durant la reproducció.
