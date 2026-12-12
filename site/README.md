# Web de signifiCAT

La versió pública inclou una escena interactiva en llengua de signes catalana, el tauler d’activitat i el paquet de l’extensió per a Chrome. El build empaqueta l’avatar, els clips de l’escena (CC BY 3.0), les llicències i el ZIP. Les rutes relatives funcionen a l’arrel d’un domini i al subdirectori de GitHub Pages.

La icona de Chrome enllaça amb la descàrrega de l’extensió i prové dels fitxers oficials de [Google Chrome](https://www.google.com/chrome/static/images/chrome-logo.svg).

```sh
npm ci --prefix web
node site/build.mjs --app
python3 -m http.server 4173 --directory site/dist
```

Obre http://127.0.0.1:4173. El tauler mostra les proves desades al navegador i el recompte del catàleg amb què s’ha compilat el paquet. Per utilitzar el micròfon, el text lliure i el mode de conversa, engega l’aplicació de desenvolupament amb el servidor signifiCAT i configura AINA Kit segons el README del projecte.

## Publicació

El workflow `.github/workflows/pages.yml` compila els canvis de `main` i `codex-a`. Només `main` publica l’artefacte de `site/dist`. A la configuració de GitHub Pages la font ha de ser **GitHub Actions**. Si s’activa després del primer push, es pot tornar a executar el workflow.
