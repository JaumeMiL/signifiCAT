# Guió de la veu en off · demo-final.mp4 (1:56)

Cada frase entra al segon indicat i no pot passar del màxim (si passa, trepitja l'acció següent).
La veu explica el que es fa a la pantalla. «Significat», «Tres Cat» i «Àlia» escrits així perquè es pronunciïn bé.

## Per generar-ho d'una sola vegada (ElevenLabs, Multilingual v2)

Enganxa aquest bloc tal qual. Les pauses `<break>` em serveixen per tallar-lo automàticament en 16 frases i posar-ne cada una al seu segon. Puja'l a la branca `demo-video` com `veu/veu-final.mp3`.

```text
Això és Significat, un intèrpret entre el català i la llengua de signes catalana. <break time="2.0s" />
A la web, premem Parla i diem: <break time="2.0s" />
Hola, on és l'hospital? <break time="2.0s" />
El text surt a sobre, i l'intèrpret virtual ho fa en llengua de signes. <break time="2.0s" />
També podem escriure. I els noms que no té, els lletreja. <break time="2.0s" />
Ara, l'extensió de Chrome. Obrim un capítol de Les Tres Bessones a Tres Cat, sense subtítols. <break time="2.0s" />
Significat escolta l'àudio, i l'intèrpret va fent el que diuen, al costat del vídeo. <break time="2.0s" />
En una notícia, seleccionem un paràgraf. Clic dret, i Interpreta en ela essa ce. <break time="2.0s" />
L'intèrpret el fa, i a la pàgina es va marcant la paraula per on va. <break time="2.0s" />
I en l'altra direcció: posem el vídeo d'una persona fent signes. <break time="2.0s" />
Els signes es reconeixen un a un: no, dormir, esperar. <break time="2.0s" />
Àlia en fa una frase en català, i el navegador la diu en veu alta. <break time="2.0s" />
També podem escriure amb signes. <break time="2.0s" />
Amb el cursor en un document, fem els signes davant la càmera, <break time="2.0s" />
i la frase s'hi escriu sola. <break time="2.0s" />
Significat. Fet amb AINA Kit. Prova-ho a signifi punt cat.
```

Si surt millor frase a frase, 16 fitxers `veu/v00.mp3` … `veu/v15.mp3` en aquest ordre.

## Segons de cada frase

| Fitxer | Entra | Màxim | Escena | Text | Què passa a la pantalla |
|---|---|---|---|---|---|
| v00 | 0:01.0 | 5.6 s | Marca | Això és Significat, un intèrpret entre el català i la llengua de signes catalana. | El símbol gira i es posa sobre el nom (0:03) |
| v01 | 0:07.3 | 3.2 s | 1 Parla → Signes | A la web, premem Parla i diem: | El punter va al botó Parla (premut a 0:10.7) |
| v02 | 0:10.9 | 1.9 s | 1 | Hola, on és l'hospital? | La frase surt escrita a 0:12.6 |
| v03 | 0:13.0 | 6.0 s | 1 | El text surt a sobre, i l'intèrpret virtual ho fa en llengua de signes. | L'intèrpret la fa de 0:12.9 a 0:18.7 |
| v04 | 0:19.4 | 5.5 s | 1 | També podem escriure. I els noms que no té, els lletreja. | S'escriu «Em dic Aina.» (0:21.3) i lletreja AINA de 0:23.4 a 0:28 |
| v05 | 0:29.9 | 6.5 s | 2 3Cat | Ara, l'extensió de Chrome. Obrim un capítol de Les Tres Bessones a Tres Cat, sense subtítols. | Vídeo de 3Cat amb el panell de l'intèrpret al costat |
| v06 | 0:36.7 | 6.0 s | 2 | Significat escolta l'àudio, i l'intèrpret va fent el que diuen, al costat del vídeo. | Després, 6 s amb només el so del capítol (fins a 0:49.5) |
| v07 | 0:50.0 | 7.0 s | 3 3CatInfo | En una notícia, seleccionem un paràgraf. Clic dret, i Interpreta en LSC. | Selecció de 0:51 a 0:53.6, menú a 0:55 |
| v08 | 0:58.0 | 6.5 s | 3 | L'intèrpret el fa, i a la pàgina es va marcant la paraula per on va. | Les paraules es van marcant fins a 1:08 |
| v09 | 1:09.0 | 4.5 s | 4 Signes → Parla | I en l'altra direcció: posem el vídeo d'una persona fent signes. | El vídeo comença a 1:13.5 |
| v10 | 1:18.4 | 4.2 s | 4 | Els signes es reconeixen un a un: no, dormir, esperar. | NO 1:17.3 · DORMIR 1:19.8 · ESPERAR 1:22.3 |
| v11 | 1:23.0 | 4.5 s | 4 | ALIA en fa una frase en català, i el navegador la diu en veu alta. | Frase a 1:26; a 1:27.6 se sent «No vagis a dormir, espera.» (veu Matxa, ja la tinc) |
| v12 | 1:30.6 | 2.8 s | 5 Document | També podem escriure amb signes. | Document buit i el panell amb la càmera |
| v13 | 1:33.8 | 5.5 s | 5 | Amb el cursor en un document, fem els signes davant la càmera, | CÓRRER 1:34.2 · ESCAPAR 1:38.2 |
| v14 | 1:43.2 | 2.6 s | 5 | i la frase s'hi escriu sola. | «El cérvol corre i s'escapa.» s'escriu a 1:45.2 |
| v15 | 1:50.0 | 5.0 s | Tancament | Significat. Fet amb AINA Kit. Prova-ho a signifi punt cat. | Nom a 1:50.5, signifi.cat a 1:51 |

Si l'escena 2 amb so no arriba, v05 i v06 canvien per: «Ara, l'extensió de Chrome. Obrim un capítol de Les Tres Bessones a Tres Cat.» i «Significat segueix els subtítols, i l'intèrpret va fent el que diuen, al costat del vídeo.»
