# Drizzle ORM — la capa de datos del backend

Referencia completa de la capa de datos: qué ORM usamos, cómo está
configurado en este proyecto, cómo se preserva la seguridad de las
filas (RLS) y cómo se escriben repositorios, migraciones y tests.

Todo lo que hay aquí está **verificado contra la base de datos real**
del proyecto (ver §12).

## 1. Índice

1. [Qué es y por qué Drizzle](#1-qué-es-y-por-qué-drizzle)
2. [Instalación y versiones](#2-instalación-y-versiones)
3. [Arquitectura de la conexión](#3-arquitectura-de-la-conexión)
4. [El esquema](#4-el-esquema)
5. [RLS](#5-rls)
6. [Migraciones](#6-migraciones)
7. [Cómo se escribe un repositorio](#7-cómo-se-escribe-un-repositorio)
8. [Tests](#8-tests)
9. [Configuración en este proyecto](#9-configuración-en-este-proyecto)
10. [Rendimiento y límites](#10-rendimiento-y-límites)
11. [Migración desde PostgREST](#11-migración-desde-postgrest)
12. [Verificación realizada](#12-verificación-realizada)
13. [Troubleshooting](#13-troubleshooting)

## 2. Qué es y por qué Drizzle

**Drizzle ORM** es un ORM de TypeScript que se parece a un constructor
de SQL tipado: escribes la consulta, el tipo sale del esquema. No es un
"query builder" genérico ni una capa que esconde el SQL: el SQL que
genera se puede leer y se parece al que escribirías a mano.

Antes de este cambio, los datos iban a Supabase por **PostgREST**: el
backend hablaba con `supabase-js`, que convertía la llamada en una
petición HTTP a la API REST de PostgREST, y la RLS la aplicaba PostgREST
en el servidor de Supabase.

Ese diseño tenía dos problemas:

- **Dos capas de red por consulta**: el backend → PostgREST → Postgres.
  Cada query de la API pagaba ese peaje.
- **Los datos no estaban tipados**: `client.from('messages')` devolvía
  `any`; los tipos de fila (`MessageRow`, `ProfileRow`…) estaban
  escritos a mano y se podían desincronizar de la tabla sin que nadie
  se enterase.

Con Drizzle el backend habla **directo con Postgres** (una sola capa de
red) y los tipos salen del esquema.

### Por qué Drizzle y no otro

| Opción | Por qué no |
| --- | --- |
| **Prisma** | Trae un motor de queries en binario, y su historial de migraciones (`prisma migrate`) habría que "line basear" contra 5 tablas que ya existían. Además, la RLS hay que montarla a mano con `SET LOCAL` dentro de `$transaction`, igual que aquí, pero con más capas. |
| **TypeORM** | Decoradores y patrón Repository que chocan con el estilo del proyecto (funciones sueltas, sin clases). La ergonomía con RLS por conexión directa es peor. |
| **Kysely** | Es un constructor de consultas, no un ORM: no tiene definición de esquema ni migraciones. Es exactamente la mitad de lo que hace falta aquí. |
| **Drizzle** ✅ | SQL-first, funciona con el driver `postgres` que ya teníamos, define el esquema en TypeScript, genera migraciones, y tiene un patrón **documentado** para Supabase + RLS ([docs de Drizzle](https://orm.drizzle.team/docs/postgresql#row-level-security)). |

## 3. Instalación y versiones

| Paquete | Versión | Para qué |
| --- | --- | --- |
| `drizzle-orm` | 0.45.4 | El ORM: esquema, consultas y migrador. |
| `drizzle-kit` | 0.31.11 (dev) | Genera migraciones a partir del esquema (`drizzle-kit generate`). |
| `postgres` | 3.4.9 | Driver de Postgres (porsager). Ya estaba: lo usaba el antiguo `schema-sync`. |
| `@electric-sql/pglite` | 0.5.10 (dev) | Postgres compilado a WebAssembly: la base de datos de los tests. |
| `@electric-sql/pglite-socket` | 0.2.13 (dev) | Expone PGlite por un socket TCP, para poder usar el driver real. |

Scripts de npm:

```bash
npm run db:generate   # genera la migración pendiente (SQL + snapshot)
npm run db:migrate    # aplica las migraciones pendientes
npm run db:studio     # abre Drizzle Studio (navegador)
npm run db:pull       # introspecciona la base de datos y actualiza el esquema
```

## 4. Arquitectura de la conexión

### 4.1 El pool

`src/database/client.ts` mantiene un único pool (`postgres.js`) contra
`SUPABASE_DB_URL`:

```ts
pool = postgres(env.SUPABASE_DB_URL, {
	prepare: false, // obligatorio con el pooler de Supabase en modo transacción
	max: 5, // pocas conexiones: el plan de Render es de 0,1 CPU
	idle_timeout: 20,
	connect_timeout: 10,
});
```

- **`prepare: false`**: con el pooler en modo transacción, las
  sentencias preparadas sobreviven al cambio de backend de la conexión
  y Postgres se queja (`prepared statement already exists`).
- **`max: 5`**: pocas conexiones a propósito. Cada transacción ocupa
  una conexión durante su vida, y el plan gratis de Render (0,1 CPU)
  no sale ganando con muchas.
- El pool se cachea (abrir una conexión por petición es caro) y se
  cierra en el apagado del servidor (`closeDb()` en `SIGTERM`/`SIGINT`).

### 4.2 Las tres personas

Toda consulta va con **uno de tres roles**. El rol decide qué filas
existen para quien pregunta.

| Helper | Rol de Postgres | RLS | Para qué |
| --- | --- | --- | --- |
| `withUserDb(userId, fn)` | `authenticated` | **Sí** | Todo lo que hace un usuario con sus datos. |
| `withAdminDb(fn)` | `service_role` | No | Lo que la RLS no sabe expresar (invitar a un grupo, listar miembros, enriquecer perfiles de otros). |
| `getDb()` | `postgres` | No | Solo el migrador (DDL). |

```ts
// El usuario solo ve y toca lo suyo: la RLS lo filtra.
const settings = await withUserDb(user.id, (db) => findSettings(db, user.id));

// Lo que la RLS no expresa: se comprueba en el código y se va con admin.
const members = await withAdminDb((db) => listMembers(db, groupId));
```

`withAdminDb` es una puerta que se abre a propósito. Cada uso debe
estar justificado por una comprobación previa en el código; la
documentación de cada repositorio lo dice.

### 4.3 Cómo se emula la RLS (lo importante)

PostgREST no es magic: lo que hace es poner los *claims* del JWT en
la sesión de Postgres y cambiar al rol `authenticated`. Al conectar
directo hay que hacerlo a mano, y eso hace `src/database/rls.ts`:

```ts
await tx.execute(sql`
	select
		set_config('request.jwt.claims', ${claims}, true),
		set_config('request.jwt.claim.sub', ${userId}, true)
`);
await tx.execute(sql`set local role ${sql.raw(role)}`);
```

| Pieza | Para qué sirve |
| --- | --- |
| `request.jwt.claims` | El payload del token. Lo lee `auth.jwt()`. |
| `request.jwt.claim.sub` | El id del usuario. Lo lee `auth.uid()`. |
| `set local role authenticated` | Baja los privilegios al rol de usuario, que es el que tiene la RLS activada. |
| El `true` final (`is_local`) | Marca los ajustes como **locales**: viven solo dentro de la transacción. |

**Por qué el `true` es obligatorio**: sin él, el rol y el usuario de una
petición se filtrarían a la siguiente (el pool reutiliza conexiones) y
un usuario vería los datos de otro. `SET LOCAL` se deshace solo al
terminar la transacción, con o sin error.

**Por qué el `sub` es el id validado**: el `userId` que se inyecta es
el que Supabase Auth ya validó (`fetchAuthUser()` / `requireAuth()`), no
el payload de un JWT sin verificar. Es estrictamente más seguro que
decodificar el token a ciegas.

**Por qué `postgres` no sirve tal cual**: el rol `postgres` de Supabase
tiene `BYPASSRLS`. Conectarse como `postgres` y consultar **no**
aplicaría la RLS: el `postgres` es miembro de `authenticated` y
`service_role`, y por eso se puede cambiar de rol.

Verificado en la base de datos real:

```
usuario real ve mensajes  : 30        (de 32: los otros 2 no son suyos)
usuario falso ve mensajes : 0         (la RLS bloquea)
service_role ve mensajes  : 32
rol dentro de la tx       : authenticated
```

### 4.4 Ciclo de vida

```
arranque → validateEnv() → migrateSchema() → createApp() → listen()
                                                    ↓
                                              SIGTERM/SIGINT
                                                    ↓
                                     chat.close() → server.close() → closeDb()
```

`migrateSchema()` verifica si hay migraciones pendientes. Sin
`DB_SYNC=true` solo informa (modo producción: el DDL se aplica desde
el pipeline); con `DB_SYNC=true` las aplica.

## 5. El esquema

`src/database/schema.ts` es la fuente de verdad **para el código**: de
ahí salen los tipos que usan los repositorios y de ahí calcula
`drizzle-kit` los cambios pendientes.

### 5.1 Tablas

| Tabla | Columnas | Notas |
| --- | --- | --- |
| `profiles` | `user_id` (PK), `name`, `theme`, `avatar_shape`, `avatar_eyes`, `avatar_color`, `avatar_url`, `level` (≥ 1, defecto 1), `created_at`, `updated_at` | Perfil por usuario. `user_id` → `auth.users(id)`. |
| `friendships` | `requester_id`, `addressee_id` (PK compuesta), `status`, `created_at`, `updated_at` | La fila es dirigida. `status` ∈ {`pending`, `accepted`}. |
| `groups` | `id` (PK), `name`, `created_by`, `created_at` | `created_by` es el administrador. |
| `group_members` | `group_id`, `user_id` (PK compuesta), `joined_at` | `group_id` → `groups(id)`. |
| `messages` | `id` (PK), `sender_id`, `recipient_id`, `group_id`, `body`, `created_at` | 1:1 (`recipient_id`) o grupo (`group_id`), nunca ambos. |
| `achievements` | `code` (PK), `title`, `description`, `tiers` (`jsonb`), `unit`, `scope`, `mode`, `metric`, `active`, `created_at`, `updated_at` | Catálogo de logros (fuente única de umbrales). |
| `achievement_progress` | `user_id`, `code` (PK compuesta), `value`, `updated_at` | Progreso por piloto: acumulado (`global`) o mejor marca (`match`). |
| `matches` | `id` (PK), `user_id`, `mode`, contadores de la partida, `created_at` | Una fila por `POST /api/matches`. |

### 5.2 Índices

| Índice | Columnas | Para qué |
| --- | --- | --- |
| `messages_conversation_idx` | `least(sender_id, recipient_id)`, `greatest(sender_id, recipient_id)`, `created_at DESC` | Historial 1:1: el par ordenado + la fecha. |
| `messages_group_idx` | `group_id`, `created_at DESC` | Historial de grupo. |

El primero es el motivo de leer el historial en descendente y devolverlo
invertido: con el par ordenado, el índice resuelve la página sin escanear.

### 5.3 Decisiones del esquema que conviene no perder de vista

1. **Las FKs hacia `auth.users` no se declaran en el esquema.** `auth`
   es un schema del proveedor: si Drizzle lo conociera, intentaría crear
   o modificar la tabla real de usuarios de Supabase. Esas FKs
   (`profiles_user_id_fkey`, `messages_sender_id_fkey`…) viven en la
   migración baseline y se mantienen a mano.
2. **Los CHECK se nombran explícitamente** con el mismo nombre que
   tienen en la base de datos real. Sin nombre, Postgres los
   autogenera (`messages_check`, `messages_check1`…) según el orden de
   creación: una base de datos nueva y la de producción acabarían con
   nombres distintos para lo mismo.
3. **Los CHECK van en el texto de la constraint**, no como parámetros.
   Con parámetros, `drizzle-kit` genera `in ($1, $2)` y el runner no
   tiene con qué sustituirlos. Por eso el esquema usa `sql.raw()` con
   listas de literales.

## 6. RLS

Las políticas viven en las migraciones (`drizzle/0000_baseline.sql` y
`drizzle/0001_abandoned_the_enforcers.sql`), en SQL explícito, y son
**19** en total (las 13 de producción más 6 de logros y partidas):

| Tabla | Política | Operación | Predicado |
| --- | --- | --- | --- |
| `profiles` | `profiles_select_own` | SELECT | `auth.uid() = user_id` |
| | `profiles_insert_own` | INSERT | `auth.uid() = user_id` |
| | `profiles_update_own` | UPDATE | `auth.uid() = user_id` |
| `friendships` | `friendships_select_involved` | SELECT | `auth.uid() = requester_id OR auth.uid() = addressee_id` |
| | `friendships_insert_requester` | INSERT | `auth.uid() = requester_id` |
| | `friendships_update_addressee` | UPDATE | `auth.uid() = addressee_id` |
| | `friendships_delete_involved` | DELETE | `auth.uid() = requester_id OR auth.uid() = addressee_id` |
| `groups` | `groups_select_member` | SELECT | `auth.uid() = created_by` o es miembro |
| | `groups_insert_creator` | INSERT | `auth.uid() = created_by` |
| | `groups_delete_creator` | DELETE | `auth.uid() = created_by` |
| `group_members` | `group_members_select_member` | SELECT | `auth.uid() = user_id` |
| `messages` | `messages_select_involved` | SELECT | es emisor o receptor, o es miembro del grupo |
| | `messages_insert_sender` | INSERT | `auth.uid() = sender_id` y (destino = grupo → es miembro) |
| `achievements` | `achievements_select_all` | SELECT | catálogo público de solo lectura |
| `achievement_progress` | `achievement_progress_select_own` | SELECT | `auth.uid() = user_id` |
| | `achievement_progress_insert_own` | INSERT | `auth.uid() = user_id` |
| | `achievement_progress_update_own` | UPDATE | `auth.uid() = user_id` |
| `matches` | `matches_select_own` | SELECT | `auth.uid() = user_id` |
| | `matches_insert_own` | INSERT | `auth.uid() = user_id` |

**Por qué el SQL va aparte y no en el esquema de Drizzle**: las
políticas usan `auth.uid()` y `EXISTS` anidados sobre `group_members`;
eso no cabe en el constructor de policies de Drizzle sin pelearse con
él. En SQL explícito se lee igual que en Supabase.

**La RLS es la segunda barrera, no la única.** El filtro por
proprietario va **además** en el código (por ejemplo
`where(eq(friendships.requesterId, userId))`). Si el filtro fallara, la
RLS seguiría bloqueando. Es defensa en profundidad: las dos capas
fallan por motivos distintos.

## 7. Migraciones

### 7.1 Configuración

`drizzle.config.ts` apunta al esquema y a la carpeta de migraciones:

```ts
export default defineConfig({
	schema: './src/database/schema.ts',
	out: './drizzle',
	dialect: 'postgresql',
	dbCredentials: { url: process.env.SUPABASE_DB_URL ?? '' },
	tablesFilter: ['public.*'], // `auth` es del proveedor: no se gestiona
});
```

`tablesFilter` es lo que impide que Drizzle intente tocar el schema
`auth` de Supabase.

### 7.2 La migración baseline

`drizzle/0000_baseline.sql` crea las 5 tablas, sus índices y sus 13
políticas. Es **idempotente a propósito** (`CREATE TABLE IF NOT EXISTS`,
`DROP POLICY IF EXISTS` + `CREATE POLICY`): la base de datos de
producción ya existía (la creó el antiguo `schema-sync`), así que la
migración se aplica encima sin tocar nada.

El orden importa: primero **todas** las tablas (las políticas de
`groups` y `messages` consultan `group_members` en un `EXISTS`, y una
política no puede referenciar una tabla que aún no existe) y después
**todas** las políticas.

Las migraciones `0001` (logros y partidas: tablas + RLS + semilla de
9 logros con `ON CONFLICT DO NOTHING`), `0005` (semilla de datos de los
logros de carrera ACH-010…013, escrita a mano con snapshot clonado
de la `0004`) y `0002` (columnas de perfil:
`name`, `level`, `avatar_color`, `avatar_url` + `CHECK`s) siguen el
mismo formato, generadas con `npm run db:generate` y revisadas a mano.
El bucket de fotos (`avatars`) queda fuera: su SQL vive en
`supabase/storage-avatars.sql` y se aplica una vez en el proyecto.

### 7.3 Estado: `drizzle.__drizzle_migrations`

Drizzle registra lo aplicado en la tabla `drizzle.__drizzle_migrations`
(el schema `drizzle` se crea solo). Con eso el arranque es idempotente:
aplicada una vez, no se repite.

### 7.4 Flujo diario

```bash
# 1. Cambias el esquema en src/database/schema.ts
npm run db:generate    # → drizzle/0001_lo_que_sea.sql + snapshot

# 2. Revisas el SQL a mano
cat drizzle/0001_lo_que_sea.sql

# 3. Lo aplicas
npm run db:migrate
```

Para SQL que Drizzle no puede expresar (una política nueva, un
trigger), se crea el archivo a mano:

```bash
npx drizzle-kit generate --custom --name=rls_nueva
# → drizzle/0002_rls_nueva.sql (vacío) con su entrada en el journal
```

Reglas al escribir una migración a mano:

- **Una sentencia por archivo**, separadas por `--> statement-breakpoint`.
- **Idempotencia**: `IF NOT EXISTS` / `DROP ... IF EXISTS`. El arranque
  puede coincidir con otro y la migración tiene que poder repetirse.
- **No tocar `auth.users`**: es del proveedor.
- Las políticas se reponen siempre: `DROP POLICY IF EXISTS` + `CREATE
  POLICY`.

### 7.5 `DB_SYNC` en el arranque

| Valor | Qué hace al arrancar |
| --- | --- |
| (por defecto) `false` | Cuenta las migraciones pendientes y avisa. **No toca la base de datos.** Es el modo de producción: el DDL se aplica desde el pipeline. |
| `true` | Aplica las migraciones pendientes. |

## 8. Cómo se escribe un repositorio

### 8.1 La forma

Un repositorio son **funciones puras de consulta**: reciben el
manejador `db` y devuelven datos. El que llama decide con qué rol se
abre la transacción.

```ts
export async function findSettings(
	db: Db,
	userId: string,
): Promise<UserSettings> {
	try {
		const row = await readSettings(db, userId);
		return row ?? { theme: null, avatar: null };
	} catch (error) {
		throw mapProfileError(error, 'read');
	}
}
```

Y el servicio, que es quien sabe con qué persona va:

```ts
const settings = await withUserDb(user.id, (db) => findSettings(db, user.id));
```

**Por qué el repositorio no abre la transacción**: para que el servicio
pueda decidir el alcance. Si el servicio necesita dos consultas
coherentes (leer y luego escribir), abre **una** transacción y las dos
operaciones van dentro:

```ts
const messages = await withUserDb(me.id, async (db) => {
	const relation = await findBetween(db, me.id, friendId);
	if (!relation || relation.status !== 'accepted') {
		throw ApiError.notFound('No friendship with this user');
	}
	return listMessages(db, me.id, friendId, query);
});
```

**Regla del servicio**: las llamadas a Supabase Auth (que son HTTP)
**no** van dentro de una transacción, para no retener una conexión
mientras se espera a la red. Por eso `enrichUsers()` (que llama a la
Admin API) está fuera del `withUserDb` de sus vecinos.

### 8.2 Traducción de errores

Los errores ya no son de PostgREST sino de Postgres. `src/database/errors.ts`
es el **único** sitio donde se traducen, para que el contrato con el
frontend no cambie:

| SQLSTATE | Qué es | Respuesta |
| --- | --- | --- |
| `42501` | Permisos insuficientes: la RLS ha rechazado la operación | 401 `Invalid or expired token` |
| `53300` | demasiadas conexiones | 429 `Too many attempts. Try again later` |
| `57P03`, `57P01`, `08006`, `08003` | La base de datos no está disponible | 503 `The authentication service is unavailable` |
| `40001`, `40P01` | Conflicto de concurrencia (reintentable) | 503 `The authentication service is unavailable` |
| cualquier otro | — | 500 con un mensaje genérico |

El detalle técnico (SQLSTATE, mensaje del motor) nunca sale del
servidor: al log, sí; a la respuesta, no.

### 8.3 Qué no hacer

- **No concatenar SQL.** Todo va con el constructor de consultas o con
  `sql` (que parametriziza).
- **No tocar `auth.users`.** Es de Supabase.
- **No saltarse el filtro por propietario** pensando que la RLS ya
  filtra. La RLS es la segunda barrera.
- **No abrir una transacción dentro de otra.** Con el pooler y con
  PGlite eso es un interbloqueo esperando.
- **No usar `withAdminDb` sin motivo.** Cada uso se justifica en el
  código.

## 9. Tests

### 9.1 PGlite: Postgres de verdad, en memoria

Los tests de datos usan **PGlite**, que es Postgres compilado a
WebAssembly. No es un doble: crea roles, aplica políticas, resuelve
`auth.uid()` y **rechaza** lo que un usuario no puede ver. Un test que
dice "el usuario A no ve los mensajes de B" comprueba el aislamiento de
verdad.

PGlite se expone por un **socket TCP local**
(`@electric-sql/pglite-socket`), así que el test usa **el mismo
driver que producción** (`postgres` + `drizzle-orm/postgres-js`): sin
casts, sin dos implementaciones que puedan divergir. Lo que se prueba es
el código que se ejecuta.

```ts
// src/testing/pglite.ts
const testDb = await createTestDatabase();  // Postgres en WASM, con la
                                            // RLS de producción
useTestDatabase(testDb);                    // apunta la capa de datos real
```

`useTestDatabase()` (en `src/testing/database.ts`) solo cambia
`SUPABASE_DB_URL` por la URL de PGlite. **No hace falta doblar el
módulo `database/client`**: el pool real, las transacciones, el `set
local role` y la RLS se ejecutan igual que en producción.

Lo que sí va doble es **Supabase Auth** (que es HTTP): `getUser`,
`listUsers`, `getUserById`… se simulan con `jest.fn()`.

### 9.2 Escribir un test de repositorio

```ts
describe('profiles.repository', () => {
	let testDb: TestDatabase;

	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ME);
		useTestDatabase(testDb);
	});

	afterAll(async () => {
		await closeTestDatabase();  // cierra el pool
		await testDb.close();       // cierra PGlite
	});

	it('does not see the row of another user (RLS)', async () => {
		await testDb.sql`insert into profiles (user_id, theme) values (${THEM}, 'violet')`;

		const settings = await asUser(testDb, ME, (db) => findSettings(db, ME));

		expect(settings).toEqual({ theme: null, avatar: null });
	});
});
```

`asUser` y `asAdmin` (`src/testing/pglite.ts`) son el equivalente en
test de `withUserDb` y `withAdminDb`.

### 9.3 Qué se prueba

| Nivel | Qué se comprueba |
| --- | --- |
| Repositorio | El SQL y la RLS: qué filas ve cada rol, qué acepta y qué rechaza la base de datos. |
| Servicio | La lógica: 404, 409, 403, el orden de las respuestas, los eventos del WebSocket. |
| Ruta | El contrato HTTP: estado, envoltura y códigos de error. |

El umbral de cobertura sigue siendo **80%** (`npm run test:cov`).

> **Nota**: PGlite necesita `--experimental-vm-modules` (carga el WASM
> con `import()` dinámico). Los scripts de `package.json` ya lo
> incluyen; si lanzas Jest a mano, pon la variable de entorno.

## 10. Configuración en este proyecto

### 10.1 Variables de entorno

| Variable | Obligatoria | Qué es |
| --- | --- | --- |
| `SUPABASE_URL` | Sí | URL del proyecto de Supabase (para Auth). |
| `SUPABASE_ANON_KEY` | Sí | Clave anónima (para Auth). |
| `SUPABASE_SERVICE_ROLE_KEY` | No (pero recomendado) | Solo servidor: borrado de cuenta, búsqueda de usuarios, enriquecimiento. |
| `SUPABASE_DB_URL` | **Sí** | Conexión directa a Postgres. La usa Drizzle. |
| `DB_SYNC` | No | `true` = aplicar migraciones al arrancar. |
| `FRONTEND_URL` | No | Origen de la web en producción: destino de los enlaces de recuperación. En desarrollo no se usa (manda localhost). |

`SUPABASE_DB_URL` es el **Connection string del pooler en modo
Transaction (puerto 6543)**: Dashboard → Database → Connection string.
Sin ella el backend no arranca (fail-fast en `validateEnv()`).

### 10.2 Puesta en marcha local

```bash
cp .env.example .env      # rellena SUPABASE_DB_URL
npm install
npm run start:dev
```

### 10.3 En producción (Render)

`render.yaml` declara `SUPABASE_DB_URL` como variable obligatoria
(sync: false: se pega en el dashboard). **Sin ella el servicio no
arranca** — es el cambio de despliegue más importante de este trabajo.

## 11. Rendimiento y límites

- **Coste por petición**: una transacción (BEGIN + `set_config` +
  `set local role` + la consulta + COMMIT). Son cuatro viajes al
  pooler. Antes eran dos viajes HTTP (PostgREST + Postgres) por
  consulta, así que el número de viajes baja, aunque cada uno sea
  pequeño.
- **Agrupar consultas**: los servicios que necesitan varias consultas
  coherentes las meten en **una** transacción. `GET /api/chat/conversations`,
  por ejemplo, abre dos en total (una para las amistades, otra para el
  último mensaje de cada hilo) en vez de una por hilo.
- **El pool es pequeño a propósito** (5 conexiones). Con el plan gratis
  de Render, más conexiones no dan más rendimiento: dan más
  interbloqueos.
- **`max: 5` y el pooler**: el pooler de Supabase multiplexa las
  conexiones de todos los clientes, así que 5 conexiones de la app
  pueden convivir con las de otros proyectos del mismo pooler.
- **Un solo origen de datos**: si algún día hubiera varias réplicas,
  el pool por proceso sigue valiendo (el pooler reparte).

## 12. Migración desde PostgREST

Para leer un query viejo y traducirlo:

| Antes (PostgREST) | Ahora (Drizzle) |
| --- | --- |
| `client.from('messages')` | `db.select().from(messages)` |
| `.select('id, body')` | `.select({ id: messages.id, body: messages.body })` |
| `.eq('sender_id', id)` | `.eq(messages.senderId, id)` |
| `.or('a.eq.1,b.eq.2')` | `.or(eq(t.a, 1), eq(t.b, 2))` |
| `.in('user_id', ids)` | `.inArray(t.userId, ids)` |
| `.lt('created_at', date)` | `.lt(t.createdAt, date)` |
| `.order('created_at', { ascending: false })` | `.orderBy(desc(t.createdAt))` |
| `.limit(10)` | `.limit(10)` |
| `.maybeSingle()` | `.limit(1)` y `[0] ?? null` |
| `.single()` | `.returning(...)` y `[0]` (con `if (!row) throw`) |
| `.insert({...}).select(...)` | `.insert(t).values({...}).returning(...)` |
| `.upsert({...}, { onConflict: 'user_id' })` | `.insert(t).values({...}).onConflictDoUpdate({ target: t.userId, set: {...} })` |
| `.delete().eq('id', id)` | `.delete(t).where(eq(t.id, id))` |
| `{ data, error }` | El valor directo (o una excepción) |

## 13. Verificación realizada

Todo lo de este documento está comprobado contra el proyecto real
`trascendence` (región `eu-west-1`):

1. **Roles**: `postgres` tiene `BYPASSRLS`; `authenticated` y `anon` no;
   `service_role` sí. `postgres` es miembro de `authenticated`,
   `anon` y `service_role` → `set local role` es posible.
2. **RLS con el código de la app** (no con SQL a mano):

   ```
   usuario real ve mensajes  : 30        (de 32: los otros 2 no son suyos)
   usuario falso ve mensajes : 0         (la RLS bloquea)
   service_role ve mensajes  : 32
   rol dentro de la tx       : authenticated
   auth.uid() del real       : 718e26fa-… | esperado: 718e26fa-…
   ```

3. **Migración baseline sobre la base real**: las 39 sentencias se
   aplican sin error (las tablas ya existen → `IF NOT EXISTS` las
   deja igual; las políticas se reponen). Ejecutado dentro de una
   transacción con `ROLLBACK`: la base de datos real queda intacta.
4. **PGlite**: crea roles, aplica políticas y resuelve `auth.uid()`
   (verificado: 2 mensajes insertados → el usuario ve 1, el otro 0).
5. **Suite completa**: 554 tests en 36 ficheros, sin fallos.

## 14. Troubleshooting

| Síntoma | Causa | Solución |
| --- | --- | --- |
| `Invalid environment variables: SUPABASE_DB_URL` | Falta la variable | Añádela al `.env` (pooler, puerto 6543) |
| `prepared statement already exists` | Pooler con sentencias preparadas | `prepare: false` en el pool (ya está) |
| `permission denied for table X` | La consulta va con el rol equivocado | Usa `withUserDb` (RLS) o `withAdminDb` (bypass) según corresponda |
| Un usuario ve datos de otro | La consulta va con `service_role` | Revisa que no se use `withAdminDb` donde no toca |
| `auth.uid()` devuelve null | Faltan los claims | Comprueba que la transacción pase por `withRls` (`rls.ts`) |
| Un test ve datos que no debería | El test no usa PGlite | `useTestDatabase(testDb)` antes de la primera consulta |
| `A dynamic import callback was invoked without --experimental-vm-modules` | PGlite no carga el WASM | `NODE_OPTIONS=--experimental-vm-modules` (ya está en los scripts) |
| `relation "auth.users" does not exist` (en PGlite) | PGlite no trae el schema de Supabase | `bootstrapRoles()` lo crea; en producción existe |
| Faltan tablas tras desplegar | Migraciones sin aplicar | `DB_SYNC=true` en el arranque, o `npm run db:migrate` |
| `column "x" does not exist` | El esquema de TypeScript y la base no coinciden | `npm run db:generate` + `npm run db:migrate` |
