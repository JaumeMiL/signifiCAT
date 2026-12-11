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
4. Obre un vídeo en català, prem PONT a la barra d’extensions i tria **Inicia PONT**. El mateix menú permet aturar-lo, canviar la velocitat i triar entre l’avatar 3D i el 2D.
5. Arrossega la capçalera per moure el panell o la nansa inferior per canviar-ne la mida. La finestra mostra el text i les gloses a mesura que l’avatar signa.

## Subtítols i àudio

PONT comença llegint la pista de subtítols del vídeo o els subtítols que el reproductor mostra en pantalla. Si YouTube ofereix el botó de subtítols, PONT els activa i els torna a deixar com estaven quan tanca el panell.

Si el vídeo està en marxa i no apareixen subtítols, l’extensió intenta capturar l’àudio de la pestanya iniciada amb el botó de PONT. El panell indica aquesta transició. L’àudio es continua sentint i s’envia en fragments WAV al servidor local perquè el transcrigui. La transcripció requereix que el servidor tingui accés a AINA. Els subtítols visibles segueixen el camí curt de text cap a gloses i avatar. En mode 3D, el primer fragment pot començar en 2D mentre Chrome prepara el model i les textures.

Requereix Chrome 116 o posterior. El resultat depèn del tipus de subtítols, del temps de resposta del servidor i de quant triga l’avatar a carregar els primers clips.

## Proves

```sh
node --test extension/test/*.test.mjs
node extension/build.mjs
```

El build reutilitza l’avatar 3D de PONT i en copia el model Rocketbox i la llicència MIT. El panell mostra els crèdits dels clips durant la reproducció.
