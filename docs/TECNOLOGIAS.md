# TECNOLOGÍAS — stack del backend y cómo se usa cada pieza

Mapa de todo lo que corre en este backend: qué es cada tecnología,
para qué la usamos aquí y dónde vive en el código. Las versiones son
las instaladas (`package.json` + `package-lock.json`); si actualizas
una, actualiza también su fila.

## 1. Mapa rápido

| Capa            | Tecnología             | Versión  | Para qué aquí                                        |
| --------------- | ---------------------- | -------- | ---------------------------------------------------- |
| Runtime         | Node.js                | 24.x     | Ejecutar el servidor (`engines`)                     |
| Lenguaje        | TypeScript             | 5.9      | Todo el código (`strictNullChecks`)                  |
| Framework HTTP  | Express                | 5.2      | Rutas REST, middlewares, errores                     |
| Tiempo real     | ws                     | 8.22     | Chat 1:1 por WebSocket (§5)                          |
| Base de datos   | Supabase (Postgres 17) | —        | Tablas `profiles`, `friendships`, `messages` + Auth  |
| **Capa de datos** | **Drizzle ORM**      | 0.45     | Esquema, consultas tipadas y migraciones (§6)        |
| Driver de BD    | postgres (porsager)    | 3.4      | Conexión directa a Postgres que usa Drizzle          |
| Auth            | @supabase/supabase-js  | 2.117    | Solo Supabase Auth (login, registro, Admin API)      |
| Migraciones     | drizzle-kit            | 0.31     | Genera el SQL de los cambios de esquema (§6)        |
| Validación      | Zod                    | 4.6      | Bodies, queries, env vars y modelos                  |
| Seguridad HTTP  | helmet + cors          | 8.3/2.8  | Cabeceras y orígenes permitidos                      |
| Configuración   | dotenv                 | 18.0     | Cargar `.env` en local                               |
| Tests           | Jest + ts-jest         | 30.5     | Unitarios (`*.spec.ts`, umbral 80%)                  |
| Tests HTTP/WS   | supertest + `ws`       | 7.3/8.22 | e2e contra la app y sockets reales                   |
| Tests de datos  | PGlite                 | 0.5      | Postgres real en WASM como base de datos de test     |
| Calidad         | ESLint + Prettier      | 9.39/3.9 | Lint tipado y formato (tabs)                         |
| Despliegue      | Render (plan free)     | —        | Servicio `transcendence-backend`, región `frankfurt` |

## 2. Node.js + TypeScript

El servidor corre en **Node.js 24** (`"engines": { "node": "24.x" }`
en `package.json`: Render instala esa versión). El código es
**TypeScript** con `strictNullChecks` y `target ES2023`, compilado con
`tsc` a `dist/` (`npm run build`, lo que ejecuta Render).

- En desarrollo se usa `tsx` (`npm run start:dev`): ejecuta el
  TypeScript directo con recarga, sin compilar.
- `nodenext` en `module`/`moduleResolution`: los imports relativos
  llevan extensión (`.js`) aunque el fichero sea `.ts`.
- Punto de entrada: `src/main.ts` (valida env → `syncSchema()` →
  `createApp()` → `listen` + gateway del chat).

## 3. Express 5

Framework HTTP minimalista: enruta peticiones a funciones y encadena
middlewares. Aquí vive en `src/app.ts` (`createApp()`) y `src/routes.ts`.

- **Middlewares globales, en orden**: `helmet()` (cabeceras de
  seguridad) → `cors()` (orígenes de `CORS_ORIGIN`) → `express.json()`
  (body JSON, límite 100 KB).
- **Rutas por dominio** (`src/<dominio>/<dominio>.routes.ts`),
  montadas en `src/routes.ts` bajo `/api`. Solo `/` y `/health`
  cuelgan fuera.
- **Validación con Zod** (`parseOrThrow`): el body/query se valida
  contra un esquema y lo que sale es ya el tipo (`z.infer`), así que
  tipo y validación no pueden desincronizarse.
- **Errores unificados**: todo fallo acaba en `ApiError` y el
  `errorHandler` lo traduce al sobre `{ success, data, error }` con
  su `code` estable ([API.md](API.md) §2).
- **Auth por Bearer**: `requireAuth()` valida el token contra
  Supabase Auth y deja el usuario en `res.locals`; `parseBearerToken()`
  solo extrae el token cuando es el propio proveedor quien valida
  (logout, settings, friends, chat).

## 4. Supabase: Postgres + Auth + RLS

Supabase es Postgres gestionado con Auth incorporada (proyecto
`trascendence`, región `eu-west-1`). Detalle en [SUPABASE.md](SUPABASE.md).

- **Tablas propias** (`public.profiles`, `public.friendships`,
  `public.messages`, `public.groups`, `public.group_members`,
  `public.achievements`, `public.achievement_progress`,
  `public.matches`): definidas en el esquema de Drizzle
  (`src/database/schema.ts`) y aplicadas al arrancar por el migrador
  (ver §6). Las fotos viven en el bucket `avatars` de Storage, fuera
  de Drizzle (ver [SUPABASE.md](SUPABASE.md) §9).
- **Auth**: registro, login, sesiones y borrado van contra Supabase
  Auth; el backend es un proxy con validación y modelos propios. El
  frontend **nunca** habla con Supabase directamente (manual de uso
  en [AUTH.md](AUTH.md)).
- **RLS (Row Level Security)**: cada tabla trae sus políticas desde el
  primer día — cada usuario solo lee/escribe sus filas
  (`auth.uid() = …`). El backend consulta **directo a Postgres** y
  emula la RLS: fija los claims del usuario en la sesión y baja al rol
  `authenticated` antes de cada transacción (§6).
- **Keys**: la `anon` respeta RLS y vale en cliente y servidor; la
  `service_role` hace bypass y vive **solo** en el servidor para la
  Admin API (detalle de perfiles al listar amigos, borrado de cuenta,
  registro y login con nombre, edición de perfil, subida de fotos).
  Jamás sale en una respuesta ni va al repo (`.env` ignorado).

## 5. WebSockets (chat en tiempo real)

### 5.1. Qué son

HTTP es **petición-respuesta**: el cliente pregunta, el servidor
contesta y la conexión se cierra. Para un chat eso obligaría a
preguntar "¿hay algo nuevo?" cada segundo (_polling_): lento y
derrochador.

Un **WebSocket** es un **canal bidireccional y persistente** sobre la
misma conexión TCP:

1. El cliente pide un _upgrade_ (`GET /api/chat` con cabecera
   `Upgrade: websocket`).
2. El servidor acepta con `101 Switching Protocols` y, desde ahí,
   **ambos lados envían frames cuando quieren**, sin nuevas
   peticiones. Ideal para "el amigo me escribe y me llega al
   instante".
3. Cada lado puede cerrar cuando quiera (códigos como `1001` al
   apagar, o `4401` personalizado si no te autenticas).

El protocolo lo define [RFC 6455](https://datatracker.ietf.org/doc/html/rfc6455):
handshake HTTP, después frames binarios o de texto, más **ping/pong**
de control para detectar conexiones muertas.

### 5.2. Cómo lo usamos aquí (`ws` 8.22)

La librería `ws` es el servidor/cliente WebSocket de referencia en
Node: sin magia, solo sockets y eventos. Nuestro gateway vive en
`src/chat/chat.gateway.ts`:

- **Mismo servidor y puerto** que la API: `new WebSocketServer({
server, path: '/api/chat' })` atiende solo upgrades a esa ruta
  (enganchado en `src/main.ts`, cerrado en `SIGTERM`/`SIGINT`).
- **El token no va en la URL** (acabaría en logs): el cliente conecta
  anónimo y el **primer frame debe ser**
  `{ "type": "auth", "token": "…" }`. Sin auth en 5 s, o con token
  inválido → frame `{ type: "error", code: "UNAUTHORIZED" }` y cierre
  `4401`.
- **Frames de la app** (validados con Zod, objeto estricto):
  el cliente envía `{ type: "send", to: "<uuid>", body: "1–1000" }`
  donde `to` es un amigo aceptado o un grupo del que se es miembro;
  el servidor responde `{ type: "sent", … }` al emisor y
  `{ type: "message", id, from, to, body, at }` al destinatario si está
  conectado (en grupo, `to` es el UUID del grupo). Cualquier error es `{ type: "error", code }`
  (`BAD_FRAME`, `NOT_FRIENDS`, `INTERNAL_ERROR`) **sin tumbar** la
  conexión: solo el auth fallido la cierra.
- **Solo entre amigos aceptados o miembros del grupo**: cada `send`
  comprueba la fila en `friendships` o la membresía en
  `group_members` antes de guardar. Sin relación → error y nada se
  persiste.
- **Entrega en memoria** (`ConnectionRegistry`: `Map<userId,
Set<socket>>`). Vale con una sola instancia (nuestro caso en
  Render); si algún día hay varias, ese registro se sustituye por
  Redis pub/sub sin tocar el protocolo. En grupo se emite a cada
  miembro conectado excepto al emisor.
- **Heartbeat cada 30 s** (ping/pong): Render corta conexiones
  ociosas, y los sockets muertos se terminan. El frontend debe
  reconectar con backoff (ver [CHAT.md](CHAT.md)).
- **Offline = guardado, no perdido**: si el destinatario no está
  conectado, el mensaje queda en `messages` y se lee con
  `GET /api/chat/:userId/messages` (cursor `before` + `limit`).

## 6. Capa de datos: Drizzle ORM (`drizzle-orm` 0.45 + `postgres` 3.4)

**Drizzle** es el ORM: define el esquema en TypeScript
(`src/database/schema.ts`), genera las consultas tipadas y las
migraciones. Detalle completo en **[ORM.md](ORM.md)**.

- **Conexión directa a Postgres** con el driver `postgres`
  (porsager) contra el pooler de Supabase (`SUPABASE_DB_URL`,
  `prepare: false` obligatorio en modo transacción). Se acabaron las
  dos capas de red de PostgREST: ahora hay una.
- **Tres roles, como personas**: `withUserDb` (rol `authenticated`,
  con RLS), `withAdminDb` (rol `service_role`, bypass) y `getDb()` (DDL).
  El que elige es el servicio, no el repositorio.
- **La RLS se emula a mano**: antes de cada transacción se fijan los
  claims del usuario (`request.jwt.claims`) y se baja al rol
  `authenticated` con `SET LOCAL` (local: no se filtra a la siguiente
  petición, que reutiliza conexión). El `sub` inyectado es el id ya
  validado por Supabase Auth.
- **Migraciones** con `drizzle-kit`: `npm run db:generate` produce el
  SQL y `npm run db:migrate` lo aplica. Al arrancar, el servidor
  comprueba si hay migraciones pendientes y, solo con `DB_SYNC=true`,
  las aplica; en producción el DDL se aplica desde el pipeline.
- **Tests contra PGlite** (Postgres real en WebAssembly) en vez de
  dobles: los tests comprueban la RLS de verdad.

## 7. Zod 4

Validación y tipos de una sola definición (`docs/API.md` § Modelos):

- Bodies, params y queries se validan con `parseOrThrow(schema, …)`:
  lo que sale es ya el tipo (`z.infer`), y lo que falla es 400 con
  detalle por campo (`{ field, message }`).
- Objetos **estrictos**: una clave de más es 400 (así un `role:
"admin"` inyectado no cuela).
- `src/models/*.model.ts` es la fuente de verdad del contrato; los
  enums (temas, formas de avatar, estados) son gemelos de los `CHECK`
  de la BD y de las listas del frontend.

## 8. Tests y calidad

- **Jest 30 + ts-jest**: `*.spec.ts` junto al código; umbral de
  cobertura **80%** bloqueante (`npm run test:cov`).
- **PGlite** (`@electric-sql/pglite`): Postgres real compilado a WASM
  como base de datos de los tests, expuesto por socket para usar el
  mismo driver que producción. Los tests de datos comprueban la RLS de
  verdad, no un doble. Detalle en [ORM.md](ORM.md) §9.
- **`supertest`**: e2e HTTP contra la app en memoria; lo que necesita
  Supabase real se salta sin credenciales (`describe.skip`) para no
  acoplar el CI a la nube.
- **`ws` como cliente en tests**: el gateway se prueba con sockets
  reales contra servidor efímero (puerto 0): entrega, errores,
  timeout de auth, heartbeat y cierre.
- **ESLint 9 tipado + Prettier** (tabs, comillas simples): `npm run
lint` debe pasar antes de cada push. Detalle en [TESTS.md](TESTS.md).

## 9. Despliegue (Render)

Servicio `transcendence-backend` en región `frankfurt` (gratis y
cerca de Supabase), plan free (0,1 CPU / 512 MB), definido como
código en `render.yaml` (Blueprint): `npm ci && npm run build` →
`node dist/main.js`, health check en `/health`. Cada push a `main`
redespliega solo. Secretos como variables del dashboard, nunca en el
repo. Detalle y límites del plan gratuito en [DEPLOY.md](DEPLOY.md).
