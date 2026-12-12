# Vídeo de la demo de signifiCAT

**`significat-demo.mp4`** · 2 min 49 s, 1920 × 1080, amb veu en off en català, subtítols cremats i rètols. `significat-demo.srt` porta els mateixos subtítols a part.

| Temps | Segment (`segments/`) | Què s'hi veu | Veu en off |
|---|---|---|---|
| 0:00 | `00-logo` | El símbol es construeix i vola fins a la «i» del nom | «signifiCAT. Un pont entre el català i la llengua de signes.» |
| 0:07 | `01-portada` | La portada de signifi.cat i clic a «Prova-ho» | «Moltes persones sordes tenen la llengua de signes com a primera llengua, i gairebé res del que es publica en català els arriba en la seva llengua.» |
| 0:17 | `02-parla-signes` | «Parla → Signes»: «Hola, on és l'hospital?» en veu i «Em dic Aina.» escrit (lletreja el nom) | «Parla en català, i un intèrpret virtual ho diu en llengua de signes.» · «També ho pots escriure. Els noms propis, els lletreja.» |
| 0:43 | `03-extensio-video` | 3Cat, «Les Tres Bessones i els tres porquets», amb l'intèrpret al costat seguint els subtítols, traduïts per ALIA-40B | «Qualsevol vídeo, també. Les Tres Bessones i els tres porquets, a 3Cat, en llengua de signes.» · «L'extensió de Chrome posa l'intèrpret al costat del vídeo, i segueix els subtítols o l'àudio.» |
| 1:10 | `04-extensio-text` | Notícia de 3CatInfo (Premis Gaudí): se selecciona un paràgraf → «Interpreta en LSC» → ALIA-40B el tradueix i es marca cada paraula (13 de 13) | «Selecciona un text d'una web, i l'intèrpret te'l fa al moment.» · «I marca a la pàgina la paraula que va fent.» |
| 1:38 | `05-signes-parla` | «Signes → Parla» → «Prova amb el vídeo» → NO · DORMIR · ESPERAR → «No vagis a dormir, espera.» | «I al revés: fas els signes davant la càmera, i signifiCAT ho diu en veu.» |
| 2:00 | `06-escriu-amb-signes` | **Presa de reserva** a ZeroGPT: la frase s'escriu sola al quadre | «Fins i tot pots escriure amb signes, a qualsevol web.» |
| 2:22 | `07-com-funciona` | «Com funciona» (les dues direccions) i «AINA Kit» | «Com funciona? Whisper escolta. ALIA-40B tradueix entre el català i les glosses. I Matxa hi posa la veu. Tres models de l'AINA Kit, i un model propi que llegeix els signes.» |
| 2:35 | `08-mobil` | L'app al mòbil | «I també al mòbil, com una app.» |
| 2:41 | `09-tancament` | Logo, signifi.cat i «Fet a l'AINA Hack 2026 per alquerIA» | «signifiCAT. Un pont entre el català i la llengua de signes.» |

## Per canviar-ne una part

- **L'escena 5 amb la vostra presa (Word):** substituïu `segments/06-escriu-amb-signes.mp4` per la vostra (1920 × 1080, 30 fps, H.264 + AAC 48 kHz estèreo) i torneu a unir els segments en ordre: `ffmpeg -f concat -safe 0 -i llista.txt -c:v libx264 -crf 21 -c:a aac significat-demo.mp4`, amb `llista.txt` fet de línies `file 'segments/00-logo.mp4'`… La frase de veu és `veu/v5.wav` (3,7 s).
- **La veu:** cada frase és un WAV a `veu/` (v0a, v0b, v1, v1b, v2, v2b, v3, v3b, v4, v5, v6, v7, v8; u1 i u4 són les frases que «diu» la persona i la web). És la veu catalana del sistema (macOS, «Montse»); si teniu ElevenLabs, genereu les mateixes frases i passeu-me-les o digueu-me que les canviï.
- `preses/` té les preses sense veu ni rètols.

## Com s'ha gravat (i què no és de veritat)

- Tot s'ha gravat en un Chrome sense finestra: les webs són les de veritat (signifi.cat, 3cat.cat, zerogpt.com) i l'extensió és la de `main`.
- **Amb ALIA de veritat:** les escenes de l'extensió (0:43 i 1:10) s'han gravat amb el servidor local amb la clau d'AINA; les respostes de `/api/cat2gloss` porten `engine: alia-40b`. La web publicada (0:17 i 1:38) fa la glossa al navegador, sense servidor.
- El reconeixement de veu del navegador està simulat a 0:17 (un navegador sense finestra no en té): el text «sentit» s'injecta; la glossa i l'avatar són els de la web.
- El menú del clic dret i el popup de l'extensió no surten en una gravació sense finestra: l'acció es fa igual i un rètol ho diu.
- No hi ha el so del vídeo de 3Cat ni la veu de la web: la frase «No vagis a dormir, espera.» la diu la mateixa veu del muntatge.
