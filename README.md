# PONT

Traductor bilateral entre la llengua de signes catalana (LSC) i el català, per a l'acollida d'un pacient sord a urgències. Prototip de l'Aina Hack 2026.

L'abast, les tasques i el calendari són a [docs/PLA.md](docs/PLA.md). El repartiment de la feina en tres dispositius, amb què toca a cadascun, és a [docs/PARALLEL.md](docs/PARALLEL.md).

## Posada en marxa

Cal `uv` (Python) i Node 22.

```bash
make setup
```

Després, en dos terminals:

```bash
make server
```

```bash
make web
```

Obre http://localhost:5173 amb Chrome i dona permís a la càmera.

## Gravar signes

1. A **Gravar**, escriu el teu nom, tria la tanda i el conjunt de signes i prem **Comença**.
2. Per a cada repetició: mans en repòs mentre el marc és blau, signa quan es torna taronja i sona el senyal, torna al repòs.
3. Espai fa pausa, Retrocés esborra l'última presa i la fletxa dreta salta el signe.
4. Si atures una tanda a mitges, en tornar a començar només es demana el que falta.
5. A **Revisar** hi ha el progrés per signe i persona. Cada presa es pot reproduir i esborrar.

Només es desen els punts clau del cos i les mans, a `data/takes/`. No es desa vídeo.

## Proves

```bash
make test
```

```bash
make e2e
```

`make e2e` fa una tanda sencera amb un signant simulat contra un servidor i una carpeta de dades temporals.
