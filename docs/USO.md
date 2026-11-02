# Uso del repositorio backend

Todo el código del backend de Transcendence vive aquí: API, lógica del juego
en tiempo real, chat y autenticación. Stack: **Express 5 + TypeScript +
Supabase** (Postgres gestionado). Qué es cada pieza y cómo se usa aquí:
**[TECNOLOGIAS.md](TECNOLOGIAS.md)**.

Este repo es un **submódulo** del padre `Transcendence`: GitHub lo versiona
por separado y el padre solo guarda un puntero a su commit.

## 1. Alcance: qué va aquí y qué no

**Sí:** código backend, tests del backend, su `package.json`/`Dockerfile`,
docs propias del backend.

**No:** código de frontend (va en `Transcendence-frontend`), secretos
(`.env` nunca se commitea). El SQL relacional lo genera Drizzle
(`drizzle/`); el único SQL a mano del repo es el de Storage
(`supabase/storage-avatars.sql`), que Drizzle no puede gestionar.
Otro SQL suelto va en `database/` del padre.

## 2. Mapa de ramas

| Rama            | Propósito                                                                   | Se mergea a       | Protegida                       |
| --------------- | --------------------------------------------------------------------------- | ----------------- | ------------------------------- |
| `main`          | Código estable. El padre solo apunta a commits de aquí                      | — (destino final) | Sí, solo vía PR desde `develop` |
| `develop`       | Integración: aquí se juntan los apartados antes de liberar                  | `main`            | Sí, solo vía PR                 |
| `test`          | Infraestructura de tests: config de Jest, `supertest`, `PGlite`, tests base  | `develop`         | No (PR recomendado)             |
| `autenticacion` | Login con Supabase Auth, refresh, 2FA **con sus tests**                     | `develop`         | No (PR recomendado)             |
| `schema-sync`   | Verificación y creación de tablas al arrancar (ya integrado: ahora es Drizzle) | `develop`     | No (PR recomendado)             |

Convención para futuros apartados: una rama por tema con nombre en
minúsculas (`juego`, `chat`, `perfil`…), siempre creada **desde `develop`**,
nunca desde `main`. Cada rama de apartado incluye sus propios tests:
no se mergea a `develop` sin tests en verde.

## 3. Flujo de trabajo

Se trabaja siempre desde la copia integrada en el padre
(`Transcendence/backend`), nunca clonando este repo por separado,
para no perder la referencia del puntero.

```bash
cd Transcendence/backend
git checkout develop && git pull        # partir de un develop actualizado
git checkout <apartado>                 # test, autenticacion, ...
# ... editar ...
git add -A
git commit -m "feat: descripción en imperativo"
git push
```

PR en GitHub del apartado contra `develop` (`Transcendence-backend`).
Cuando `develop` integra lo previsto, PR de `develop` → `main`.
Tras cada merge a `main`, alguien actualiza el puntero en el padre:

```bash
git checkout main && git pull          # traer el merge (dentro de backend/)
cd .. && git add backend && git commit -m "chore: update backend pointer" && git push
```

> Sin ese último paso el equipo sigue viendo el backend antiguo aunque tu
> código ya esté en `main`.

## 4. Convención de commits

`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:` en minúsculas
e imperativo ("add", no "added").

## 5. Variables de entorno y arranque

```bash
cp .env.example .env   # y rellena tus valores; .env jamás se commitea
npm install            # instala dependencias
npm run start:dev      # arranca en modo watch en http://localhost:3000
curl http://localhost:3000/health   # debe devolver {"status":"ok",...}
```

| Variable                    | Obligatoria  | Qué es y de dónde sale                                                                                             |
| --------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------ |
| `SUPABASE_URL`              | Sí           | URL del proyecto (`https://<ref>.supabase.co`). Dashboard → Project Settings → Data API                            |
| `SUPABASE_ANON_KEY`         | Sí           | Clave pública anon (respeta RLS). Dashboard → API Keys                                                             |
| `SUPABASE_SERVICE_ROLE_KEY` | Solo servidor | Solo servidor (bypass RLS + Admin API). Sin ella responden 500 el borrado de cuenta, la búsqueda de usuarios y el enriquecimiento de perfiles. El arranque avisa si falta. Jamás sale del servidor |
| `SUPABASE_DB_URL`           | Sí           | **Conexión directa a Postgres** (la usa Drizzle). Dashboard → Database → Connection string → **pooler Transaction (6543)**. Sin ella la app no arranca |
| `DB_SYNC`                   | No           | `true` = aplicar al arrancar las migraciones pendientes. En producción el DDL se aplica desde el pipeline          |
| `PORT`                      | No (3000)    | Puerto local                                                                                                       |
| `TEST_USER_EMAIL`           | No           | Solo tests: email de un usuario de prueba para el e2e de login                                                     |
| `TEST_USER_PASSWORD`        | No           | Solo tests: contraseña de ese usuario (nunca se commitea)                                                          |

`src/config/env.validation.ts` valida todo al arrancar (fail-fast):
sin URL, key ni conexión a la base de datos válidos la app no arranca.
Para rotar una key: genera la nueva en Dashboard → actualiza tu `.env`
→ avisa al equipo. Las keys nunca van en código, PRs ni capturas.

| Script                                 | Uso                                  |
| -------------------------------------- | ------------------------------------ |
| `npm run start:dev`                    | Desarrollo con recarga (`tsx watch`) |
| `npm run build` + `npm run start:prod` | Compilar con `tsc` y servir `dist/`  |
| `npm test` / `test:e2e` / `test:cov`   | Tests (ver §6)                       |
| `npm run db:generate` / `db:migrate`   | Migraciones de la base de datos (Drizzle) |

Despliegue en Render (servicio, variables, verificación y límites del
plan gratuito): **[DEPLOY.md](DEPLOY.md)**.

El contrato HTTP (envoltura `{ success, data, error }`, rutas y códigos
de error) está en **[API.md](API.md)**. Detalle a fondo de la base de
datos (política de keys, RLS, troubleshooting): **[SUPABASE.md](SUPABASE.md)**.
La capa de datos (Drizzle, conexión, RLS emulada, migraciones, tests):
**[ORM.md](ORM.md)**.

## 6. Tests

Ver **[TESTS.md](TESTS.md)**: comandos, dónde va cada test, plantillas
(unit pura, servicio mockeado, controlador, e2e con skip) y checklist
pre-merge. Regla de oro: `npm run test:cov` en verde (≥80%) para mergear
a `develop`.

## 7. Estilo de código

Tabs, no espacios. Lo imponen `.prettierrc` (`useTabs`) y `.editorconfig`;
`npx prettier --check` y el lint deben pasar antes de cada push.
Los `.md` quedan con espacios a propósito.
