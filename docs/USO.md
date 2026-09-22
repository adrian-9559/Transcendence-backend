# Uso del repositorio backend

Todo el código del backend de Transcendence vive aquí: API, lógica del juego
en tiempo real, chat y autenticación. Stack aún sin definir.

Este repo es un **submódulo** del padre `Transcendence`: GitHub lo versiona
por separado y el padre solo guarda un puntero a su commit.

## 1. Alcance: qué va aquí y qué no

**Sí:** código backend, tests del backend, su `package.json`/`Dockerfile`,
docs propias del backend.

**No:** código de frontend (va en `Transcendence-frontend`), SQL suelto
(va en `database/` del padre), secretos (`.env` nunca se commitea).

## 2. Flujo de trabajo

Se trabaja siempre desde la copia integrada en el padre
(`Transcendence/backend`), nunca clonando este repo por separado,
para no perder la referencia del puntero.

```bash
cd Transcendence/backend
git checkout main && git pull          # partir de un main limpio
git checkout -b feat/mi-cambio
# ... editar ...
git add -A
git commit -m "feat: descripción en imperativo"
git push -u origin feat/mi-cambio
```

PR en GitHub contra `Transcendence-backend`, merge a `main`. Tras el merge:

```bash
git checkout main && git pull          # traer el merge
```

Y alguien actualiza el puntero en el padre (ver guía del padre):

```bash
cd .. && git add backend && git commit -m "chore: update backend pointer" && git push
```

> Sin ese último paso el equipo sigue viendo el backend antiguo aunque tu
> código ya esté en `main`.

## 3. Convención de commits

`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:` en minúsculas
e imperativo ("add", no "added").

## 4. Ramas

`main` protegida (solo vía PR). Ramas de trabajo: `feat/*`, `fix/*`.
Borra la rama tras el merge para mantener el repo limpio.
