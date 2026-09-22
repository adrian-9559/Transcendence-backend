# Supabase — conexión y política de datos

Base de datos de Transcendence: **Supabase gestionado**
(proyecto `trascendence`, región eu-west-1, Postgres 17).
Sin tablas aún: el schema llegará en su propia rama.

## 1. Setup local

```bash
cp .env.example .env   # y rellena tus valores; .env jamás se commitea
```

| Variable                    | Qué es                                                           |
| --------------------------- | ---------------------------------------------------------------- |
| `SUPABASE_URL`              | URL del proyecto (`https://<ref>.supabase.co`)                   |
| `SUPABASE_ANON_KEY`         | Clave pública anon: respeta RLS, vale en cliente y servidor      |
| `SUPABASE_SERVICE_ROLE_KEY` | Solo servidor, bypass RLS. Solo se añade cuando un caso lo exija |
| `PORT`                      | Puerto local (defecto 3000)                                      |

`src/config/env.validation.ts` valida todo al arrancar (fail-fast):
si falta la URL o la key, la app no arranca en vez de petar en la
primera query.

## 2. Arquitectura de la conexión

- `src/supabase/supabase.module.ts` — módulo `@Global()`: el cliente
  está disponible en toda la app sin importar el módulo en cada sitio.
- `src/supabase/supabase.service.ts` — `SupabaseService` con `client`
  (`supabase-js`) y `ping()` (health contra `/auth/v1/health`).
- `src/health/health.controller.ts` — `GET /health` → 200
  `{ status: 'ok', supabase: 'connected' }` o 503 si no hay conexión.

Para usar la BD en un servicio nuevo, inyecta y listo:

```ts
constructor(private readonly supabase: SupabaseService) {}
// this.supabase.client.from('users').select('*')
```

## 3. Política de keys

- Hoy solo existe la **anon key**: respeta RLS y vale para cliente
  y servidor.
- La **service_role** (bypass RLS) solo se añadirá cuando un caso lo
  exija (p. ej. tareas admin), vivirá solo en el `.env` del servidor
  y jamás saldrá de ahí.
- Rotación: genera la nueva en Supabase Dashboard → actualiza tu
  `.env` local → avisa al equipo. Las keys nunca van en código,
  ni en PRs, ni en capturas.

## 4. Roadmap RLS

Cuando se cree el schema, cada tabla llega con sus políticas RLS desde
el primer día. Hasta entonces no hay nada que configurar.

## 5. Troubleshooting

| Síntoma                                             | Causa                                                | Solución                                                     |
| --------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------ |
| La app no arranca: "Variables de entorno inválidas" | Falta `SUPABASE_URL` o `SUPABASE_ANON_KEY` en `.env` | Copia `.env.example` y rellena                               |
| `GET /health` → 503 local                           | Sin red o key revocada                               | Revisa conexión y que la key siga válida en Dashboard        |
| `GET /rest/v1/` → 401 "Only service_role"           | La raíz PostgREST exige service_role                 | Normal: el health usa `/auth/v1/health`, válido con anon key |

## 6. Schema-sync (verificación de tablas al arrancar)

Al arrancar, `SchemaSyncService.sync()` (desde `main.ts`, antes del
`listen`) compara `src/database/table.registry.ts` con
`information_schema.tables` y actúa según `DB_SYNC`:

| Situación             | Sin `DB_SYNC`   | Con `DB_SYNC=true`       |
| --------------------- | --------------- | ------------------------ |
| Sin `SUPABASE_DB_URL` | Omite (warning) | Omite (warning)          |
| Tabla existe          | Nada            | Nada                     |
| Tabla falta           | Warning         | Ejecuta su DDL y la crea |

Detalles:

- Conexión SQL directa con el paquete `postgres` (`supabase-js` no
  ejecuta DDL). Usa el pooler Supavisor (puerto 6543) con
  `prepare: false` (obligatorio en modo transacción) y una sola
  conexión (`max: 1`).
- Sin `SUPABASE_DB_URL` la app arranca igual (solo warning).
- Con `SUPABASE_DB_URL` pero BD inalcanzable, el arranque falla
  (fail-fast): suele ser password mal copiada.
- Todo el DDL del registro lleva `IF NOT EXISTS`: idempotente ante
  arranques simultáneos (varias réplicas no se pisan).

### Añadir una tabla (3 pasos)

1. Añade `{ name, ddl }` a `TABLES` en `table.registry.ts`
   (snake_case + `CREATE TABLE IF NOT EXISTS`).
2. `table.registry.spec.ts` impone la convención automáticamente.
3. Arranca con `DB_SYNC=true` una vez (o deja que el deploy lo haga).

### Troubleshooting schema-sync

| Síntoma                                 | Causa                       | Solución                                                   |
| --------------------------------------- | --------------------------- | ---------------------------------------------------------- |
| `SASL : password authentication failed` | Password mal copiada        | Pégala de Dashboard → Database; si lleva `@#%`, URL-encode |
| `prepared statement already exists`     | Pooler sin `prepare: false` | No tocar la opción `prepare: false` del servicio           |
| Crea la tabla pero el health sigue 503  | Son checks distintos        | `/health` mira Auth API, no las tablas: revisa la key      |
