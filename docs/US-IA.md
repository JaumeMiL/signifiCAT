# signifiCAT · Declaració d'ús d'IA

Esborrany del carril C (divendres 11/12, 23.25). **L'equip l'ha de revisar i completar** abans del lliurament: cal confirmar-ne cada punt i comprovar què demanen les bases.

## IA dins del producte

signifiCAT és un sistema d'IA. En temps d'execució fa servir:

- Models de l'Aina Kit, a través de l'API de l'AINA Hack: ALIA-40B (traducció entre gloses i català), Whisper Large v3 català (veu → text) i Matxa (text → veu). Vegeu `docs/FONTS-I-LLICENCIES.md`.
- MediaPipe (Google) per extreure els punts del cos i de les mans de la càmera.
- Un classificador propi de signes, entrenat per l'equip amb el Corpus LSC de l'IEC i amb gravacions de l'equip.

Límits que cal dir al jurat:
- La traducció la fa un model de llenguatge i pot equivocar-se. Per això signifiCAT mostra sempre les gloses i el text, i demana confirmació («Ho he entès bé?») quan el reconeixement no està segur.
- Ningú de l'equip és signant natiu. Els signes no han estat validats per una persona sorda o intèrpret.
- No és un dispositiu mèdic ni substitueix un intèrpret professional.

## IA per construir-lo

El codi s'ha escrit amb assistents de programació, amb una persona de l'equip al darrere de cada carril, que decideix què es fa, revisa el resultat i el prova:

- **Carril A (reconeixement i avatar 3D):** Claude (Anthropic), més Codex (OpenAI) per a peces concretes (classificador MLP, retargeting).
- **Carril B (avatar i clips):** Claude (Anthropic).
- **Carril C (llengua, conversa, documentació):** Claude (Anthropic).

Els commits fets amb un assistent ho indiquen amb una línia `Co-Authored-By`. Les decisions de producte, l'abast, el guió de la demo i la presentació són de l'equip.

També s'ha fet servir el xat de la plataforma de la hackató per provar els models.
