# Uso del repositorio backend

Todo el código del backend de Transcendence vive aquí: API, lógica del juego
en tiempo real, chat y autenticación. Stack: **NestJS 11 + Supabase**
(Postgres gestionado).

Este repo es un **submódulo** del padre `Transcendence`: GitHub lo versiona
por separado y el padre solo guarda un puntero a su commit.

## 1. Alcance: qué va aquí y qué no

**Sí:** código backend, tests del backend, su `package.json`/`Dockerfile`,
docs propias del backend.

**No:** código de frontend (va en `Transcendence-frontend`), SQL suelto
(va en `database/` del padre), secretos (`.env` nunca se commitea).

## 2. Mapa de ramas

| Rama | Propósito | Se mergea a | Protegida |
|---|---|---|---|
| `main` | Código estable. El padre solo apunta a commits de aquí | — (destino final) | Sí, solo vía PR desde `develop` |
| `develop` | Integración: aquí se juntan los apartados antes de liberar | `main` | Sí, solo vía PR |
| `test` | Infraestructura de tests: config de Jest, `supertest`, `pg-mem`, tests base | `develop` | No (PR recomendado) |
| `autenticacion` | Login 42, JWT, 2FA **con sus tests** | `develop` | No (PR recomendado) |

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

## 5. Variables de entorno y Supabase

```bash
cp .env.example .env   # y rellena tus valores; .env jamás se commitea
```

| Variable | Qué es |
|---|---|
| `SUPABASE_URL` | URL del proyecto (`https://<ref>.supabase.co`) |
| `SUPABASE_ANON_KEY` | Clave pública anon: respeta RLS, puede usarse en cliente y servidor |
| `SUPABASE_SERVICE_ROLE_KEY` | Solo servidor, bypass RLS. Solo se añade cuando un caso lo exija |
| `PORT` | Puerto local (defecto 3000) |

`src/config/env.validation.ts` valida todo al arrancar (fail-fast).
Para rotar una key: genera la nueva en Supabase Dashboard → actualiza tu
`.env` local → avisa al equipo para que actualice el suyo. Las keys nunca
van en código, ni en PRs, ni en capturas.

### 5.1 Arquitectura de la conexión

- `src/supabase/supabase.module.ts` — módulo `@Global()`: el cliente está
  disponible en toda la app sin importar el módulo en cada sitio.
- `src/supabase/supabase.service.ts` — `SupabaseService` con `client`
  (`supabase-js`) y `ping()` (health contra `/auth/v1/health`).
- `src/health/health.controller.ts` — `GET /health` → 200
  `{ status: 'ok', supabase: 'connected' }` o 503 si no hay conexión.

Para usar la BD en un servicio nuevo, inyecta y listo:

```ts
constructor(private readonly supabase: SupabaseService) {}
// this.supabase.client.from('users').select('*')
```

### 5.2 Política de keys y roadmap RLS

- Hoy solo existe la **anon key**: respeta RLS y vale para cliente y servidor.
- La **service_role** (bypass RLS) solo se añadirá cuando un caso lo exija
  (p. ej. tareas admin), vivirá solo en el `.env` del servidor y jamás
  saldrá de ahí.
- Aún no hay tablas en el proyecto Supabase `trascendence`: cuando se cree
  el schema llegará con sus políticas RLS desde el primer día.

## 6. Tests

```bash
npm test          # unitarios (*.spec.ts junto al código)
npm run test:e2e  # end-to-end (test/*.e2e-spec.ts, app real)
npm run test:cov  # cobertura; falla bajo el 80% (bloqueante)
```

Reglas:

- **Unit: prohibida la red.** `SupabaseService` siempre mockeado
  (`useValue` en el módulo de test o `jest.spyOn(global, 'fetch')`).
  Ver `supabase.service.spec.ts` y `health.controller.spec.ts`.
- **E2E: app real con `supertest`.** Los que necesiten Supabase leen el
  `.env` y se saltan sin credenciales (`describe.skip`), para no acoplar
  el CI a la nube. Ver `test/health.e2e-spec.ts`.
- **`pg-mem`** está instalado para cuando haya repositorios con SQL
  directo; mientras todo pase por `supabase-js`, basta con mocks.
- Toda rama de apartado mergea a `develop` solo con `npm run test:cov`
  en verde.

## 7. Estilo de código

Tabs, no espacios. Lo imponen `.prettierrc` (`useTabs`) y `.editorconfig`;
`npx prettier --check` y el lint deben pasar antes de cada push.
Los `.md` quedan con espacios a propósito.
