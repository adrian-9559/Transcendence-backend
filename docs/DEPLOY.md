# Deploy — backend en Render

Despliegue git-driven desde `main` con runtime nativo de Node (sin
Docker). Render reconstruye y redespliega en cada push a la rama
linkeada; si un build falla, sigue corriendo la versión anterior.

## 1. Crear el servicio

Opción A (recomendada): linkear el repo en el dashboard — Render
detecta `render.yaml` y crea el servicio `transcendence-backend` con
la configuración ya puesta. Solo pide los valores de `SUPABASE_URL`,
`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL` y
`CORS_ORIGIN`.

Opción B (manual): Dashboard → New → Web Service → repo
`Transcendence-backend`, rama `main`, con estos valores:

| Ajuste            | Valor                                                |
| ----------------- | ---------------------------------------------------- |
| Language          | `Node`                                               |
| Region            | `Frankfurt` (gratis y cerca de Supabase `eu-west-1`) |
| Branch            | `main`                                               |
| Build Command     | `npm ci && npm run build`                            |
| Start Command     | `node dist/main.js`                                  |
| Plan              | `Free` (0,1 CPU / 512 MB)                            |
| Health Check Path | `/health`                                            |

La versión de Node sale de `engines` en `package.json` (`24.x` con
cota superior: Render avisa que un rango sin cota como `>=20`
resuelve al último major y puede romper el build).

## 2. Variables

**Poner** en el dashboard (Environment → Secrets donde aplique).
Detalle de cada variable en [USO.md](USO.md) §5 y política de keys en
[SUPABASE.md](SUPABASE.md) §3:

| Variable                    | Valor                                                                    |
| --------------------------- | ------------------------------------------------------------------------ |
| `SUPABASE_URL`              | URL del proyecto Supabase                                                |
| `SUPABASE_ANON_KEY`         | Anon key del Dashboard                                                   |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role del Dashboard (obligatoria: sin ella responden 500 el borrado de cuenta, la búsqueda de usuarios y todo lo que enriquezca perfiles —amigos, conversaciones) |
| `SUPABASE_DB_URL`           | **Obligatoria**: Connection string del **pooler en modo Transaction (6543)**. La usa Drizzle para leer y escribir datos. Sin ella el backend no arranca |
| `CORS_ORIGIN`               | Dominio del frontend en prod                                             |
| `FRONTEND_URL`              | Origen del frontend en prod: destino de los enlaces de recuperación. Si falta, se usa el primer `CORS_ORIGIN`; sin ninguno, el correo cae en la Site URL y el log avisa |

**No poner:**

| Variable          | Por qué no                                                                         |
| ----------------- | ---------------------------------------------------------------------------------- |
| `PORT`            | Lo inyecta Render solo; la app ya lo lee                                           |
| `NODE_ENV`        | No lo necesitamos; el build usa devDeps y el runtime no                            |
| `DB_SYNC`         | En producción el DDL se aplica desde el pipeline; el arranque solo informa de si quedan migraciones pendientes |
| `TEST_USER_*`     | Solo para el e2e local; el test se salta sin ellas                                 |

> **Migraciones**: al arrancar, el backend comprueba si hay
> migraciones pendientes y lo deja escrito en los logs. Para aplicarlas
> en producción, `npm run db:migrate` desde un entorno con
> `SUPABASE_DB_URL` (o pon `DB_SYNC=true` temporalmente). La migración
> baseline es idempotente: aplicarla sobre una base ya existente no
> rompe nada. Detalle en [ORM.md](ORM.md) §6.

> **Fotos de perfil**: el bucket `avatars` y sus policies no los
> gestiona Drizzle: se aplican una vez con el SQL de
> `supabase/storage-avatars.sql` (Dashboard → SQL editor). Sin este
> paso, `POST /api/auth/avatar` responde 500 en producción.

`/health` es solo liveness (200 siempre, sin dependencias; ver
[API.md](API.md) §4). No usar `/health/ready` como health check:
devuelve 503 si Supabase no contesta y el orquestador reiniciaría
instancias sanas.

## 3. Verificación

```bash
BASE=https://transcendence-backend-6pzf.onrender.com
curl $BASE/health                                        # 200
curl $BASE/health/ready                                  # 200, supabase: connected
curl -X POST $BASE/api/auth/login \
  -d '{"email":"fake@example.com","password":"x"}'       # 401 INVALID_CREDENTIALS
```

En los logs debe aparecer `API listening on ...` y ningún
`Invalid environment variables`. Si aparece
`N pending migration(s) (DB_SYNC=false)`, el esquema está desfasado:
aplica las migraciones (ver §2).

## 4. Limitaciones del plan gratuito

- **Se apaga a los 15 min sin tráfico**: la primera petición tras el
  reposo tarda ~1 min (página de carga de Render). Para el juego en
  tiempo real habrá que subir a un plan de pago.
- 750 h/mes por workspace; sin shell SSH; 512 MB de RAM.
- Sin discos: el filesystem es efímero (no nos afecta: todo el estado
  vive en Supabase).
- Si el frontend también va a Render, cada servicio consume sus horas.
