# Routes API — catálogo de rutas

Índice rápido de todas las rutas del backend. Para el contrato completo
de cada una (tablas de campos, ejemplos y errores), ver [API.md](API.md);
para la guía de integración del frontend, ver [AUTH.md](AUTH.md).

Base local: `http://localhost:3000` · Producción:
<https://transcendence-backend-6pzf.onrender.com>

| #   | Método   | Ruta                 | Auth   | Descripción                     |
| --- | -------- | -------------------- | ------ | ------------------------------- |
| 1   | `GET`    | `/`                  | —      | Identidad y versión de la API   |
| 2   | `GET`    | `/health`            | —      | Liveness: la app está viva      |
| 3   | `GET`    | `/health/ready`      | —      | Readiness: ¿responde Supabase?  |
| 4   | `POST`   | `/api/auth/register` | —      | Crear cuenta                    |
| 5   | `POST`   | `/api/auth/login`    | —      | Autenticar y obtener sesión     |
| 6   | `GET`    | `/api/auth/me`       | Bearer | Perfil del portador del token   |
| 7   | `POST`   | `/api/auth/logout`   | Bearer | Revocar la sesión               |
| 8   | `GET`    | `/api/auth/settings` | Bearer | Leer los ajustes guardados      |
| 9   | `PATCH`  | `/api/auth/settings` | Bearer | Guardar theme y/o avatar        |
| 8   | `DELETE` | `/api/auth/account`  | Bearer | Borrar la cuenta (irreversible) |

---

## 1. `GET /`

Identidad del servicio. Sin parámetros.

→ `200 { success, data: { name, version, docs }, error: null }`

## 2. `GET /health`

Liveness sin dependencias: 200 mientras el proceso esté vivo. Es lo que
vigila el health check de la plataforma.

→ `200 { success, data: { status: "ok", uptime }, error: null }`

## 3. `GET /health/ready`

Liveness + conectividad real con Supabase.

→ `200 { success, data: { status: "ok", supabase: "connected", uptime }, error: null }`
→ `503 SERVICE_UNAVAILABLE` si Supabase no responde.

## 4. `POST /api/auth/register`

Crea la cuenta. Body JSON estricto (claves extra → 400):

```json
{
	"email": "ada@example.com",
	"password": "Secreto-Seguro1",
	"name": "Ada Lovelace"
}
```

- `email`: formato válido (se normaliza a minúsculas).
- `password`: 6–200 caracteres, con minúscula, mayúscula y número.
- `name`: nombre visible, 1–50 caracteres.

→ `201 { success, data: { user, session, emailConfirmationRequired }, error: null }`
→ `400 BAD_REQUEST` · `409 CONFLICT` (email ya registrado) · `429` · `503`

## 5. `POST /api/auth/login`

Autentica con email + contraseña (aquí **no** se aplica la política de
contraseña: una anterior debe seguir entrando).

```json
{ "email": "ada@example.com", "password": "Secreto-Seguro1" }
```

→ `200 { success, data: { user, session }, error: null }`
→ `400 BAD_REQUEST` · `401 UNAUTHORIZED` (genérico, no revela si el email existe) · `403` (email sin confirmar) · `429` · `503`

## 6. `GET /api/auth/me`

Perfil del portador del token. Cabecera obligatoria:
`Authorization: Bearer <accessToken>`.

→ `200 { success, data: { id, email, name, createdAt, lastSignInAt }, error: null }`
→ `401 UNAUTHORIZED` (sin cabecera, mal esquema o token inválido/caducado)

## 7. `POST /api/auth/logout`

Revoca la sesión en Supabase. Cabecera `Authorization: Bearer <token>`
obligatoria. Body opcional y estricto:

```json
{ "scope": "global" }
```

- Sin body → cierra solo la sesión actual (`local`).
- `"global"` → revoca todas las sesiones del usuario.

→ `200 { success, data: { loggedOut: true, scope }, error: null }`
→ `400 BAD_REQUEST` · `401 UNAUTHORIZED` · `429` · `503`

El cliente además debe borrar sus tokens: el JWT sigue válido por firma
hasta caducar, aunque Supabase ya no lo acepte.

## 8. `DELETE /api/auth/account`

Borra la cuenta del portador del token en Supabase Auth. Sin body: el
usuario se identifica por su propio token, ya validado antes de llegar
al borrado.

→ `200 { success, data: { deleted: true, userId }, error: null }`
→ `401 UNAUTHORIZED` · `429` · `500 INTERNAL_ERROR` (p. ej. service_role
mal configurada) · `503`

Es **idempotente**: si la cuenta ya no existía se responde éxito igual.
Es **irreversible** e invalida todas las sesiones, así que el cliente
debe descartar sus tokens igual que en el logout. Requiere
`SUPABASE_SERVICE_ROLE_KEY` en el servidor; sin ella responde 500.

## 9. `GET /api/auth/settings`

Ajustes guardados del portador del token. Sin parámetros.

→ `200 { success, data: { theme, avatar: { shape, eyes } }, error: null }`
→ `401 UNAUTHORIZED`

En cuentas anteriores a los ajustes, `theme` y `avatar` son `null`.

## 10. `PATCH /api/auth/settings`

Guarda `theme` y/o `avatar` (al menos uno, objeto estricto):

```json
{ "theme": "violet", "avatar": { "shape": "Hex flat", "eyes": "Stars" } }
```

Valores exactos del frontend (`themes.ts`, `eye.ts`): distinguen
mayúsculas. "Reducción de movimiento" no pasa por aquí: vive solo en
el frontend.

→ `200` con los ajustes actualizados
→ `400 BAD_REQUEST` · `401 UNAUTHORIZED` · `429` · `503`

---

## Notas comunes

- Toda respuesta usa la envoltura `{ success, data, error }`.
- `error.code` es estable (`BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`,
  `NOT_FOUND`, `CONFLICT`, `PAYLOAD_TOO_LARGE`, `TOO_MANY_REQUESTS`,
  `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE`); `error.message` es para
  humanos y puede cambiar.
- Ninguna ruta acepta query params ni parámetros de ruta.
- Bodies de más de 100 KB → `413 PAYLOAD_TOO_LARGE`.
- Ruta o método inexistente → `404 NOT_FOUND`.
