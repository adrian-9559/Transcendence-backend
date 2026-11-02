# Supabase — conexión y política de datos

Base de datos de Transcendence: **Supabase gestionado**
(proyecto `trascendence`, región eu-west-1, Postgres 17).
Primera tabla propia: `public.profiles` (ajustes por usuario, ver §4).

## 1. Setup local

```bash
cp .env.example .env   # y rellena tus valores; .env jamás se commitea
```

| Variable                    | Qué es                                                           |
| --------------------------- | ---------------------------------------------------------------- |
| `SUPABASE_URL`              | URL del proyecto (`https://<ref>.supabase.co`)                   |
| `SUPABASE_ANON_KEY`         | Clave pública anon: respeta RLS, vale en cliente y servidor      |
| `SUPABASE_SERVICE_ROLE_KEY` | Solo servidor, bypass RLS. Solo se añade cuando un caso lo exija |
| `SUPABASE_DB_URL`           | **Obligatoria**: conexión directa a Postgres (pooler, puerto 6543) |
| `DB_SYNC`                   | `true` = aplicar migraciones al arrancar (por defecto, no)       |
| `PORT`                      | Puerto local (defecto 3000)                                      |

`src/config/env.validation.ts` valida todo al arrancar (fail-fast):
si falta la URL, la key o la conexión a la base de datos, la app no
arranca en vez de petar en la primera query.

`SUPABASE_DB_URL` es el *Connection string* del **pooler en modo
Transaction (6543)**: Dashboard → Database → Connection string. La usa
Drizzle para leer y escribir los datos (ver [ORM.md](ORM.md)).

## 2. Arquitectura de la conexión

Hay **dos clientes** y no se confunden:

- **Supabase Auth** (`src/supabase/supabase.client.ts`) —
  `supabase-js` contra la API de Auth: login, registro, sesiones,
  borrado de cuenta, búsqueda de usuarios. `getSupabaseClient()`
  devuelve el cliente cacheado y `pingSupabase()` hace el health contra
  `/auth/v1/health`.
- **Los datos** (`src/database/client.ts`) — Drizzle conectado
  **directo a Postgres** por `SUPABASE_DB_URL`. Ya no pasan por
  PostgREST: cada consulta va a la base de datos con el rol que le
  toca (`authenticated` con RLS, o `service_role` cuando el caso lo
  exige).

```ts
// Auth (supabase-js)
const { data, error } = await getSupabaseClient().auth.signInWithPassword({ … });

// Datos (Drizzle): el usuario solo ve lo suyo (la RLS lo filtra)
const rows = await withUserDb(userId, (db) => db.select().from(friendships));
```

Para leer o escribir datos **nunca** se usa `supabase-js`: se usa
`withUserDb` / `withAdminDb` (ver [ORM.md](ORM.md) §4).

- `src/health/health.routes.ts` — `GET /health` → 200 siempre
  (liveness, sin dependencias) y `GET /health/ready` → 200
  `{ status: 'ok', supabase: 'connected' }` o 503 si no hay conexión.

## 3. Política de keys

- La **anon key** respeta RLS y vale para cliente y servidor.
- La **service_role** (bypass RLS + Admin API) es **obligatoria**: sin
  ella responden 500 el borrado de cuenta, la búsqueda de usuarios, el
  enriquecimiento de perfiles, el registro (comprueba el nombre), el
  login con nombre y la subida de fotos. Vive solo en el `.env` del
  servidor y jamás sale de ahí.
- Rotación: genera la nueva en Supabase Dashboard → actualiza tu
  `.env` local → avisa al equipo. Las keys nunca van en código,
  ni en PRs, ni en capturas.

## 4. Tabla `profiles` y RLS

`public.profiles` guarda el perfil de cada usuario (`name`,
`theme`, `avatar_shape`, `avatar_eyes`, `avatar_color`, `avatar_url`
—ruta de la foto en el bucket—, `level` con `DEFAULT 1`),
referenciada a `auth.users(id)` con `ON DELETE CASCADE`. Los valores
válidos los imponen `CHECK`s gemelos de los enums de
`src/models/settings.model.ts` (`name` admite `NULL` para cuentas
anteriores; `level >= 1`).

RLS activada con tres políticas (definidas en
`drizzle/0000_baseline.sql`): cada usuario solo puede leer,
insertar y actualizar **su propia fila** (`auth.uid() = user_id`). No
hay política de borrado: solo el cascade o la service_role borran.
El backend accede con el rol `authenticated` y los claims del usuario
en la sesión, así que ni siquiera necesita service_role para ajustes.

Crear la tabla en un entorno nuevo: una sola ejecución local con
`SUPABASE_DB_URL` y `DB_SYNC=true` (o `npm run db:migrate`). En
producción (Render) el arranque **comprueba** si faltan migraciones y
avisa, pero no las aplica salvo `DB_SYNC=true`: un parpadeo del pooler
no debe tumbar la app (ver [DEPLOY.md](DEPLOY.md)).

## 5. Tabla `friendships` y RLS

`public.friendships` guarda las relaciones entre usuarios. La fila es
dirigida (`requester_id` → `addressee_id`, ambos FK a `auth.users(id)`
con `ON DELETE CASCADE`) con `status` (`pending`/`accepted`, por
defecto `pending`). La PK del par impide duplicados y un `CHECK`
impide la auto-amistad.

RLS activada con cuatro políticas (en `drizzle/0000_baseline.sql`):

| Política                       | Permite                                                |
| ------------------------------ | ------------------------------------------------------ |
| `friendships_select_involved`  | Leer filas donde participa (`SELECT`)                  |
| `friendships_insert_requester` | Crear solo como `requester_id` (`INSERT`)              |
| `friendships_update_addressee` | Modificar solo como `addressee_id` (`UPDATE`: aceptar) |
| `friendships_delete_involved`  | Borrar donde participa (`DELETE`)                      |

Sin política de borrado ajeno ni de escritura cruzada: nadie lee,
acepta ni borra relaciones en las que no participa. El backend opera
con el rol `authenticated` y los claims del propio usuario (RLS) y solo
usa service_role para enriquecer con perfiles públicos.

## 6. Tabla `messages` y RLS

`public.messages` guarda el historial del chat 1:1 y de grupo: `sender_id`
FK a `auth.users(id)` con `ON DELETE CASCADE`, `recipient_id` anulable
(grupo) y `group_id` anulable FK a `groups(id)`, `body` de 1 a 1000
caracteres, `created_at`. Un `CHECK` obliga a que exactamente uno de
`recipient_id`/`group_id` esté presente (el destino es o un amigo o un
grupo, nunca ambos ni ninguno), otro impide auto-mensajes; un índice
cubre la conversación por par ordenado (`least`/`greatest` +
`created_at DESC`) y otro el historial por grupo (`group_id` +
`created_at DESC`).

RLS activada con dos políticas (en `drizzle/0000_baseline.sql`): leer donde
se participa —emisor, receptor o miembro del grupo— (`SELECT`) y
escribir solo como emisor (y como miembro si es de grupo) (`INSERT`
con `auth.uid() = sender_id`). Sin `UPDATE` ni `DELETE`: los mensajes
son inmutables. El WebSocket y el historial operan con el rol
`authenticated`, sin service_role.

## 7. Tablas `groups` y `group_members` con RLS

`public.groups` (`id`, `name` de 1 a 50 caracteres, `created_by` FK a
`auth.users(id)`, `created_at`) más `public.group_members`
(`group_id` + `user_id` como PK compuesta, ambas FK con
`ON DELETE CASCADE`, `joined_at`). Borrar un usuario o un grupo
arrastra sus membresías; borrar un grupo arrastra sus mensajes.

El creador del grupo es su **administrador** (`groups.created_by`): es
el único que puede eliminarlo y el único al que se le puede sacar.
`created_by` es anulable (`ON DELETE SET NULL`): si se borra la cuenta
del administrador, el grupo se queda sin administrador y ya nadie
puede eliminarlo.

RLS activada en ambas, con visibilidad "solo miembros": `SELECT` en
`groups` exige ser miembro o creador (el creador debe ver el grupo
recién creado antes de que existan membresías), `INSERT` exige
`auth.uid() = created_by`, `DELETE` exige `auth.uid() = created_by`
(solo el administrador borra) y `SELECT` en `group_members` solo
devuelve las filas propias (`auth.uid() = user_id`, sin subconsultas:
una que se mire a sí misma provoca recursión infinita). No hay
`INSERT`/`UPDATE` directos para el rol autenticado en `group_members`:
altas, invitaciones y salidas pasan por las rutas, que operan con
service_role tras comprobar la membresía con el token del usuario.

> **Migración en la base ya desplegada**: la migración baseline
> (`drizzle/0000_baseline.sql`) es **idempotente**: se puede aplicar
> encima de la base que ya existe sin tocar las tablas (usa
> `CREATE TABLE IF NOT EXISTS`) y repone las políticas (`DROP POLICY
> IF EXISTS` + `CREATE POLICY`). Para aplicarla:
>
> ```bash
> npm run db:migrate
> ```
>
> En un entorno nuevo, lo mismo: la migración crea todo.

## 8. Tablas `achievements`, `achievement_progress` y `matches`

El catálogo de logros vive en la base de datos (una sola fuente para
los umbrales):

- `public.achievements` (`code` PK estable, `title`, `description`,
  `tiers` `jsonb`, `unit`, `scope` ∈ {`global`, `match`}, `mode`
  anulable, `metric` documental, `active`, `created_at`). Añadir un
  logro es un `INSERT`; los inactivos se ocultan sin borrar progreso.
- `public.achievement_progress` (`user_id`, `code`, PK compuesta, ambas
  FK con `ON DELETE CASCADE`, `value` `numeric`, `updated_at`). Semántica
  por `scope`: `global` = acumulado de siempre, `match` = mejor marca
  en una sola partida (solo sube). Sin fila no hay progreso (se lee 0).
- `public.matches` (una fila por `POST /api/matches`: `user_id`, `mode`,
  contadores de la partida, `created_at`).

Las tres van con RLS (`authenticated` solo lee catálogo y toca sus
filas propias; sin `DELETE`). Ver [ORM.md](ORM.md) §6. Los umbrales
que comparan el frontend y el backend salen de aquí: no duplicarlos
en código.

## 9. Storage: bucket `avatars`

Las fotos de perfil viven en el bucket **`avatars`** de Supabase
Storage (lectura pública, escritura mediada por el backend con
`service_role`). No lo gestiona Drizzle (`tablesFilter` solo cubre
`public.*`): el SQL está versionado en
`supabase/storage-avatars.sql` y se aplica **una vez** en el proyecto
(Dashboard → SQL editor). Es idempotente (policies con `DROP ... IF
EXISTS`).

El objeto se nombra `<userId>/<uuid>.<ext>` (nunca con datos del
usuario) y `profiles.avatar_url` guarda la **ruta**, no la URL: la
pública se construye al responder (`/storage/v1/object/public/avatars/…`).
Reemplazar borra el objeto anterior; borrar la foto (`DELETE
/api/auth/avatar`) borra el objeto y deja `avatar_url` a null.

## 10. Troubleshooting


| Síntoma                                            | Causa                                                | Solución                                                     |
| -------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------ |
| La app no arranca: "Invalid environment variables" | Falta `SUPABASE_URL`, `SUPABASE_ANON_KEY` o `SUPABASE_DB_URL` en `.env` | Copia `.env.example` y rellena                     |
| `GET /health/ready` → 503 local                    | Sin red o key revocada                               | Revisa conexión y que la key siga válida en Dashboard        |
| `POST /api/auth/login` → 401 siempre               | Usuario inexistente o contraseña mala (correcto)     | Crea el usuario en Supabase Dashboard → Authentication       |
| `GET /rest/v1/` → 401 "Only service_role"          | La raíz PostgREST exige service_role                 | Normal: el health usa `/auth/v1/health`, válido con anon key |
| `permission denied for table X`                    | La consulta va con el rol equivocado                | `withUserDb` (RLS) o `withAdminDb` (bypass), según el caso   |

## 11. Migraciones (Drizzle)

Ver **[ORM.md](ORM.md)**: la capa de datos completa (Drizzle, la
conexión, la RLS emulada, el esquema, las migraciones y los tests).

Resumen: el esquema vive en `src/database/schema.ts`; el SQL
aplicable, en `drizzle/`. Al arrancar, `migrateSchema()` compara lo
aplicado (tabla `drizzle.__drizzle_migrations`) con lo que hay en la
carpeta: sin `DB_SYNC` solo informa, con `DB_SYNC=true` aplica lo
pendiente. Para cambiar el esquema: `npm run db:generate` (SQL +
snapshot) y `npm run db:migrate` (aplicar).
