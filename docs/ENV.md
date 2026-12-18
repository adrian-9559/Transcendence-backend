# Variables de entorno — el contrato completo

Fuente de verdad: `src/config/env.validation.ts` (esquema Zod que se
valida al arrancar; si algo obligatorio falta, el proceso no levanta y
dice qué variable falla). Copia de trabajo comentada en `.env.example`
(raíz del repo, nunca commiteado).

## Tabla

| Variable | Obligatoria | Defecto | Para qué |
| --- | --- | --- | --- |
| `SUPABASE_URL` | sí | — | URL del proyecto Supabase (Auth, Storage, Admin). URL válida. |
| `SUPABASE_ANON_KEY` | sí | — | Clave pública `anon`: verificar tokens y flujo de usuario. La web no la usa directamente (pasa por el frontend). |
| `SUPABASE_SERVICE_ROLE_KEY` | no* | — | Clave `service_role`: salta la RLS y desbloquea la Admin API. Sin ella responden 500 el borrado de cuenta, la búsqueda de usuarios y el enriquecimiento; el arranque avisa. **Nunca sale del servidor.** |
| `SUPABASE_DB_URL` | sí | — | Conexión **directa** a Postgres para Drizzle. Debe empezar por `postgresql://`. En Supabase: Dashboard → Database → Connection string → **Pooler en modo Transaction** (puerto 6543; el de sesión 5432 también vale). |
| `DB_SYNC` | no | `false` | `true` aplica las migraciones pendientes al arrancar. En producción (`false`) solo se informa de cuántas quedan: se aplican a mano o con `npm run db:migrate`. En el Docker local va `true`. |
| `PORT` | no | `3000` | Puerto HTTP. |
| `CORS_ORIGIN` | no | *(vacío)* | Lista separada por comas de orígenes permitidos. Sin valor (dev) se permite todo. En producción: el dominio del frontend en Render — y ojo, el **primer** origen de la lista es el respaldo de los enlaces de recuperación. |
| `FRONTEND_URL` | no | *(vacío → primer `CORS_ORIGIN` no-local)* | Origen de la web en producción al que apuntan los emails de Supabase (recuperación). Ver `PASSWORD_RECOVERY.md` §3.1.1. |

\* Opcional en el esquema, obligatoria en la práctica para esas rutas.

### Solo para tests (fuera del esquema validado)

| Variable | Para qué |
| --- | --- |
| `TEST_USER_EMAIL` / `TEST_USER_PASSWORD` | Usuario real de Supabase que usa el e2e de login (`test/auth.e2e-spec.ts`). Sin ellas, ese test se salta. Nunca commitearlas. |

Google OAuth (flujo redirect, sin popup) requiere dos variables
nuevas en el servidor, del mismo cliente OAuth que usa el frontend
(`NEXT_PUBLIC_GOOGLE_CLIENT_ID` allí):

| Variable | Valor |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Client ID del cliente OAuth web de Google Cloud Console |
| `GOOGLE_CLIENT_SECRET` | Client secret del mismo cliente (solo servidor; en Render hay que declararla y redesplegar) |

Con ellas, `POST /api/auth/google/exchange` canjea el `code` del
callback por un `idToken` y abre la sesión igual que el login; sin
alguna de las dos responde 503. El proveedor de Google en Supabase
sigue haciendo falta para `signInWithIdToken`. En Google Cloud
Console hay que registrar además el redirect URI del frontend
(`https://<dominio>/api/auth/google/callback` y el de `localhost`
en desarrollo). Ver `GOOGLE_AUTH.md`.

## Por entorno

| Entorno | Claves mínimas | Notas |
| --- | --- | --- |
| Local sin Docker | las cuatro primeras | La BD es la de producción vía pooler (`SUPABASE_DB_URL`); `DB_SYNC` mejor en `false` para no tocar prod sin querer. |
| Local con Docker (`make` en el padre) | las inyecta `docker-compose.yml` desde el `.env` de la raíz (copia comentada en `backend/.env.example`) | Postgres local con stub `auth` (`database/init.sql` del padre); `DB_SYNC=true`. |
| Render (producción) | todas + `SUPABASE_SERVICE_ROLE_KEY` | `DB_SYNC=false` (solo informa); `CORS_ORIGIN`/`FRONTEND_URL` con el dominio de Vercel. Ver `DEPLOY.md`. |

## Qué pasa si falta cada una

- Sin `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_DB_URL`: no
  arranca (error de validación con el detalle por variable).
- Sin `SUPABASE_SERVICE_ROLE_KEY`: arranca, pero borrado de cuenta,
  búsqueda de usuarios y enriquecimiento responden 500.
- Sin `CORS_ORIGIN` en producción: el navegador bloquea las llamadas
  del frontend desplegado (CORS) y los emails de recuperación pueden
  apuntar a un origen equivocado.
- `DB_SYNC=false` con migraciones pendientes: la API funciona, pero
  las tablas/columnas nuevas no existen hasta aplicarlas.
