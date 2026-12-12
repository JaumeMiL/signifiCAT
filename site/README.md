# Web de producte de PONT

La portada i el tauler són independents de la Conversa. El build copia l’avatar, els cinc clips de la demostració (CC BY 3.0), les llicències i el ZIP de l’extensió. No cal un servidor PONT per reproduir les mostres de la portada.

```sh
npm ci --prefix web
node site/build.mjs
python3 -m http.server 4173 --directory site/dist
```

Obre http://127.0.0.1:4173. El tauler desa l’activitat de la demostració al navegador. Si hi ha un servidor PONT al mateix origen, pot llegir el recompte de clips a `/api/language/status`. La còpia de GitHub Pages usa el recompte del catàleg amb què s’ha compilat. Les proves de veu accepten les tres frases incloses i fan servir el reconeixement del navegador quan està disponible.

## Publicació

El workflow `.github/workflows/pages.yml` compila els canvis de `main` i `codex-a`. Només `main` publica l’artefacte de `site/dist`. A la configuració de GitHub Pages la font ha de ser **GitHub Actions**. Si s’activa després del primer push, es pot tornar a executar el workflow.

Per comprovar el paquet de la web unificada, executa `node site/build.mjs --app`.
Empaqueta l’aplicació de `web/`, la mostra de clips i el ZIP de Chrome a `site/dist`, amb rutes relatives compatibles amb l’arrel d’un domini i amb el subdirectori de GitHub Pages.
