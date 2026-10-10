# Schema-sync — verificación y creación de tablas al arrancar

Herramienta del backend que garantiza que la base de datos tiene todas
las tablas que el código espera. Se ejecuta en cada arranque del
servidor, antes de escuchar peticiones.

## 1. Qué hace (flujo)

```
arranque → validateEnv() → syncSchema() → app.listen()
                                  │
              ┌───────────────────┼───────────────────┐
              │                   │                   │
     sin SUPABASE_DB_URL   tabla existe /      tabla falta +
       → warning,          registro vacío       DB_SYNC=true
         arranca igual       → nada              → ejecuta DDL
```

- Compara `src/database/table.registry.ts` (fuente de verdad) con
  `information_schema.tables` del schema `public`.
- Sin `SUPABASE_DB_URL`: omite con warning, la app arranca.
- Sin `DB_SYNC`: informa de lo que falta sin crear nada.
- Con `DB_SYNC=true`: ejecuta el DDL de cada tabla ausente.
- Con `SUPABASE_DB_URL` pero BD inalcanzable: **falla el arranque**
  (fail-fast; suele ser password mal copiada).

## 2. Por qué conexión SQL directa

`supabase-js` solo hace CRUD/RPC: **no ejecuta DDL**. Por eso el sync
usa el paquete `postgres` contra el pooler Supavisor (puerto 6543) con
`prepare: false` (obligatorio en modo transacción) y una sola conexión
(`max: 1`). El resto de la app sigue usando `supabase-js`.

## 3. Archivos

| Archivo                          | Rol                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `src/database/table.registry.ts` | Fuente de verdad: `TABLES: TableDefinition[]` (`profiles`, `friendships`, `messages`) |
| `src/database/schema-sync.ts`    | Lógica de verificación/creación + reporte                                             |
| `src/main.ts`                    | Invoca `syncSchema()` antes del `listen` y loguea el reporte                          |

## 4. Añadir una tabla (3 pasos)

1. Añade `{ name, ddl }` a `TABLES`:

```ts
{
	name: 'users',
	ddl: `CREATE TABLE IF NOT EXISTS users (
		id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
		email text UNIQUE NOT NULL
	);`,
}
```

Convención obligatoria: nombre `snake_case` + `CREATE TABLE IF NOT EXISTS`
(idempotente ante arranques simultáneos; varias réplicas no se pisan).

El `ddl` puede llevar varias sentencias separadas por `;` (tabla +
índices + políticas RLS, como hace `profiles`): el sync las ejecuta una
a una. Cada sentencia debe ser idempotente por sí misma (`IF NOT EXISTS`
o `DROP ... IF EXISTS`). Qué tablas hay y con qué RLS, en
[SUPABASE.md](SUPABASE.md) §§4–6.

2. `table.registry.spec.ts` impone la convención automáticamente:
   si tu DDL la incumple, el test falla.
3. Arranca una vez con `DB_SYNC=true` (o deja que el deploy lo haga).

## 5. Variables necesarias

| Variable          | Obligatoria | Qué es                                                                             |
| ----------------- | ----------- | ---------------------------------------------------------------------------------- |
| `SUPABASE_DB_URL` | Solo sync   | Connection string del pooler Transaction (6543). Password del Dashboard → Database |
| `DB_SYNC`         | No          | `true` = crea lo que falte; ausente = solo verifica e informa                      |

Si la password lleva `@ # % / ?`, codifícala (`@`→`%40`, `#`→`%23`,
`%`→`%25`, `/`→`%2F`, `?`→`%3F`). Ideal: password alfanumérica y te
olvidas.

## 6. Verificación realizada (prueba live)

Probado contra el proyecto real `trascendence`:

1. Registro temporal con `_sync_probe` + arranque `DB_SYNC=true` →
   log `Tabla "_sync_probe" creada` (`1 checked, 1 created`),
   tabla confirmada en Supabase con sus columnas.
2. Segundo arranque → `1 checked, 0 created` (**idempotente**),
   `/health` en 200 en ambos.
3. Tabla borrada, registro revertido a vacío, arranque final →
   `No hay tablas registradas: verificación omitida`, health 200.

## 7. Tests

- `table.registry.spec.ts` — impone la convención del registro
  (pasa en vacío y protege las tablas futuras).
- `schema-sync.spec.ts` — módulo `postgres` mockeado:
  sin tablas (no conecta), tabla existe, falta sin flag (warning),
  falta con flag (crea), fallo de conexión (propaga, fail-fast).
- Sin red en unitarios; el live solo se prueba manualmente como en §6.
  Plantillas y convenciones de test en [TESTS.md](TESTS.md).

## 8. Troubleshooting

| Síntoma                                    | Causa                       | Solución                                                    |
| ------------------------------------------ | --------------------------- | ----------------------------------------------------------- |
| `SASL : password authentication failed`    | Password mal copiada        | Pégala de Dashboard → Database; si lleva `@#%`, URL-encode  |
| `prepared statement already exists`        | Pooler sin `prepare: false` | No tocar la opción `prepare: false` del servicio            |
| Crea la tabla pero /health/ready sigue 503 | Son checks distintos        | `/health/ready` mira Auth API, no las tablas: revisa la key |
| Duda entre Transaction/Session pooler      | —                           | Transaction (6543): el sync conecta, trabaja y desconecta   |
