# API — catálogo de rutas

Referencia de las rutas del backend, qué sirve cada una y qué datos
admite. Base local: `http://localhost:3000` · Producción:
<https://transcendence-backend-6pzf.onrender.com>

Formato de todo el tráfico: **JSON UTF-8**.

---

## 1. Resumen

> Este documento es el **contrato HTTP**: rutas, envoltura y códigos
> de error. La capa de datos (Drizzle, Postgres, RLS) es interna y no
> cambia el contrato: los estados, los mensajes y los códigos son los
> mismos de siempre. Detalle de la capa de datos en
> [ORM.md](ORM.md).

| #   | Método   | Ruta                          | Auth   | Para qué sirve                              |
| --- | -------- | ----------------------------- | ------ | ------------------------------------------- |
| 1   | `GET`    | `/`                           | —      | Identidad y versión de la API               |
| 2   | `GET`    | `/health`                     | —      | Liveness: ¿sigue viva la app?               |
| 3   | `GET`    | `/health/ready`               | —      | Readiness: ¿responde Supabase?              |
| 4   | `POST`   | `/api/auth/register`          | —      | Crear cuenta con email, contraseña y nombre |
| 5   | `POST`   | `/api/auth/login`             | —      | Autenticar con email o nombre y obtener sesión |
| 6   | `GET`    | `/api/auth/me`                | Bearer | Perfil del portador del token               |
| 7   | `POST`   | `/api/auth/logout`            | Bearer | Revocar la sesión en Supabase               |
| 7b  | `POST`   | `/api/auth/lookup`            | —      | ¿Existe cuenta con ese correo o nombre? |
| 7c  | `POST`   | `/api/auth/google`            | —      | Entrar con Google (idToken de GIS)          |
| 7d  | `GET`    | `/api/auth/google/url`        | —      | URL de consentimiento (flujo redirect)      |
| 7e  | `POST`   | `/api/auth/password/recover`  | —      | Enviar email de recuperación (siempre 200)  |
| 7f  | `POST`   | `/api/auth/password/reset`    | —      | Fijar contraseña nueva con el token del enlace |
| 8   | `DELETE` | `/api/auth/account`           | Bearer | Borrar la cuenta (irreversible)             |
| 9   | `GET`    | `/api/auth/settings`          | Bearer | Leer los ajustes guardados                  |
| 10  | `PATCH`  | `/api/auth/settings`          | Bearer | Guardar theme y/o avatar (con color)        |
| 11  | `PATCH`  | `/api/auth/profile`           | Bearer | Cambiar nombre visible y/o correo           |
| 12  | `POST`   | `/api/auth/avatar`            | Bearer | Subir o reemplazar la foto de perfil        |
| 13  | `DELETE` | `/api/auth/avatar`            | Bearer | Quitar la foto de perfil                    |
| 14  | `GET`    | `/api/friends`                | Bearer | Amigos, entrantes y salientes               |
| 15  | `GET`    | `/api/friends/:userId`        | Bearer | Relación con ese usuario                    |
| 16  | `POST`   | `/api/friends`                | Bearer | Enviar solicitud de amistad                 |
| 17  | `POST`   | `/api/friends/:userId/accept` | Bearer | Aceptar solicitud entrante                  |
| 18  | `DELETE` | `/api/friends/:userId`         | Bearer | Rechazar, cancelar o desfacer amistad       |
| 19  | `WS`     | `/api/chat`                   | Bearer | Chat 1:1 en tiempo real (frames JSON)       |
| 19b | `WS`     | `/api/race`                   | Bearer o invitado | Carrera multijugador (§41)       |
| 19c | `GET`    | `/api/race/token`             | Bearer | Access token validado para el WS de carrera (§41)     |
| 20  | `GET`    | `/api/chat/:userId/messages`   | Bearer | Historial de la conversación                |
| 21  | `GET`    | `/api/chat/conversations`     | Bearer | Resumen por amigo con último mensaje        |
| 22  | `GET`    | `/api/users`                  | Bearer | Buscar usuarios por nombre o email          |
| 23  | `GET`    | `/api/users/:id`              | Bearer | Perfil público de un piloto                 |
| 24  | `POST`   | `/api/groups`                 | Bearer | Crear grupo con invitados                   |
| 25  | `GET`    | `/api/groups`                 | Bearer | Mis grupos con sus miembros                 |
| 26  | `POST`   | `/api/groups/:groupId/members` | Bearer | Añadir un miembro                          |
| 27  | `DELETE` | `/api/groups/:groupId/members/:userId` | Bearer | Sacar a un miembro (o salir)        |
| 28  | `GET`    | `/api/groups/:groupId/messages` | Bearer | Historial del grupo                       |
| 29  | `DELETE` | `/api/groups/:groupId`   | Bearer | Eliminar el grupo (solo el administrador) |
| 30  | `GET`    | `/api/achievements`           | Bearer | Catálogo de logros con el progreso propio   |
| 31  | `POST`   | `/api/matches`                | Bearer | Registrar una partida y sus desbloqueos     |
| 32  | `GET`    | `/api/leaderboard`            | Opcional | Ranking de pilotos con filtros (sin token: público, `me: null`)             |
| 33  | `GET`    | `/api/matches`                | Bearer | Mi historial de partidas, con total y mejor puntuación |
| 34  | `PATCH`  | `/api/matches/:id/outcome`    | Bearer | Apuntar cómo acabó una partida mía (una vez) |

Lo que cuelgue de `/api` es el contrato versionado del producto. `/` y
`/health` son operativos y quedan fuera de ese contrato. Si vienes del
frontend y prefieres el manual de uso con ejemplos, empieza por
[AUTH.md](AUTH.md).

Los datos de entrada viajan en el `body` (JSON), en la query
(`GET /api/users?search=…`, historiales con `?before&limit`) o en
parámetros de ruta (`:userId`, `:groupId`, …); `POST
/api/auth/avatar`, además, acepta `multipart/form-data`.

### Requisitos comunes a todas

| Requisito      | Valor                     | Por qué                                                                                                    |
| -------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `Content-Type` | `application/json`        | Obligatorio en las rutas con body. Sin él el body no se parsea y el validación falla con 400 `BAD_REQUEST` |
| Tamaño de body | ≤ 100 KB                  | `express.json({ limit: '100kb' })`; por encima, 413                                                        |
| Origen (CORS)  | Cabecera `Origin`         | Solo se responde si está en `CORS_ORIGIN`; si la variable está vacía, se permite cualquiera                |
| TLS            | Obligatorio en producción | Render lo termina; el cliente usa `https://`                                                               |

---

## 2. Envoltura de respuesta

Toda respuesta, éxito o error, tiene las mismas tres claves:

```jsonc
// éxito
{ "success": true, "data": { }, "error": null }

// error
{
  "success": false,
  "data": null,
  "error": { "code": "UNAUTHORIZED", "message": "Invalid or expired token" }
}
```

- `code` — estable y programable. Es lo que debe consumir el cliente.
- `message` — para humanos; puede cambiar sin romper nada.
- `error.details` — solo en errores de validación (400). Lista
  `{ field, message }`, uno por dato que no cuadra.

> **Convención:** todo texto que sale del servidor va en inglés
> (errores, validaciones y logs). Los `code` y los nombres de campo
> **no** se traducen: son identificadores de contrato. Cómo reacciona
> el cliente a cada código, en [AUTH.md](AUTH.md).

> **Todos los mensajes y por qué ocurre cada uno**: §35 (catálogo de
> errores). Las tablas de cada ruta resumen los suyos; el catálogo los
> reúne todos.

### Códigos de error

| `code`                | Status | Cuándo                                           |
| --------------------- | ------ | ------------------------------------------------ |
| `BAD_REQUEST`         | 400    | Body inválido, campo que falta o JSON malformado |
| `UNAUTHORIZED`        | 401    | Token inválido o vencido (peticiones autenticadas) |
| `INVALID_CREDENTIALS` | 401    | Login: email o contraseña incorrectos            |
| `FORBIDDEN`           | 403    | Identidad válida pero sin permiso                |
| `EMAIL_NOT_CONFIRMED` | 403    | Login: la cuenta existe sin email confirmado     |
| `ACCOUNT_DISABLED`    | 403    | Login: la cuenta está deshabilitada              |
| `NOT_FOUND`           | 404    | Ruta o método inexistente                        |
| `CONFLICT`            | 409    | El recurso ya existe (email registrado)          |
| `PAYLOAD_TOO_LARGE`   | 413    | Body por encima del límite de 100 KB             |
| `TOO_MANY_REQUESTS`   | 429    | Rate limit de Supabase (login, register, logout) |
| `INTERNAL_ERROR`      | 500    | Fallo del servidor; no se filtra el detalle      |
| `SERVICE_UNAVAILABLE` | 503    | Supabase no responde                             |

---

## 3. `GET /`

Identidad y versión del servicio. Útil para comprobar a qué entorno
apunta el cliente.

**Admite:** nada. Sin body, sin cabeceras obligatorias, sin query.

**Devuelve** (200):

```json
{
	"success": true,
	"data": { "name": "Transcendence API", "version": "0.0.1", "docs": "/api" },
	"error": null
}
```

| Campo de `data` | Tipo   | Significado                       |
| --------------- | ------ | --------------------------------- |
| `name`          | string | Nombre del servicio               |
| `version`       | string | Versión del `package.json`        |
| `docs`          | string | Ruta base del contrato versionado |

```bash
curl https://transcendence-backend-6pzf.onrender.com/
```

**Errores:** ninguno propio. Si la ruta no existiera, 404 `NOT_FOUND`.

---

## 4. `GET /health`

**Liveness.** Responde 200 en cuanto el proceso levanta. No consulta
ninguna dependencia, así que da 200 aunque Supabase esté caído.

Es la ruta que vigila el health check de la plataforma de despliegue
([DEPLOY.md](DEPLOY.md)). Por eso **no** debe usarse `/health/ready`
para eso: si el proveedor cae, el orquestador reiniciaría instancias
que están perfectamente sanas.

**Admite:** nada.

**Devuelve** (200):

```json
{ "success": true, "data": { "status": "ok", "uptime": 160 }, "error": null }
```

| Campo de `data` | Tipo   | Significado                             |
| --------------- | ------ | --------------------------------------- |
| `status`        | `"ok"` | Siempre `ok` si responde                |
| `uptime`        | number | Segundos desde el arranque, redondeados |

```bash
curl https://transcendence-backend-6pzf.onrender.com/health
```

**Errores:** ninguno. Siempre 200 mientras el proceso esté vivo.

---

## 5. `GET /health/ready`

**Readiness.** Liveness más una comprobación real de conectividad con
Supabase (llama a su endpoint de salud de Auth).

Sirve para diagnóstico y para un balanceador que quiera sacar la
instancia de rotación. **No** como health check de despliegue.

**Admite:** nada.

**Devuelve** (200):

```json
{
	"success": true,
	"data": { "status": "ok", "supabase": "connected", "uptime": 161 },
	"error": null
}
```

| Campo de `data` | Tipo          | Significado                |
| --------------- | ------------- | -------------------------- |
| `status`        | `"ok"`        | Siempre `ok` si responde   |
| `supabase`      | `"connected"` | El proveedor respondió 200 |
| `uptime`        | number        | Segundos desde el arranque |

**Errores:**

| Status | `code`                | Causa                                  |
| ------ | --------------------- | -------------------------------------- |
| 503    | `SERVICE_UNAVAILABLE` | Sin red, key revocada o Supabase caído |

```bash
curl https://transcendence-backend-6pzf.onrender.com/health/ready
```

---

## 6. `POST /api/auth/register`

Crea la cuenta en Supabase Auth. Es la puerta de entrada: sin registro
no hay login.

**Admite — body (JSON), todos los campos obligatorios:**

| Campo      | Tipo   | Restricciones                                                                                                            | Obligatorio |
| ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------ | ----------- |
| `email`    | string | Formato de email válido. Se normaliza igual que en el login (trim + minúsculas)                                          | Sí          |
| `password` | string | 6 a 200 caracteres, con al menos una minúscula, una mayúscula y un número. Cada regla incumplida se informa por separado | Sí          |
| `name`     | string | Nombre visible, 1 a 50 caracteres tras recortar espacios. Se guarda en `user_metadata` y en `profiles.name`. **Único**: 409 si lo tiene otro piloto (insensible a mayúsculas) | Sí |

El objeto es **estricto**: cualquier clave adicional provoca 400.

```bash
curl -X POST http://localhost:3000/api/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","password":"Secreto-Seguro1","name":"Ada Lovelace"}'
```

**Devuelve** (201):

```json
{
	"success": true,
	"data": {
		"user": {
			"id": "11111111-1111-4111-8111-111111111111",
			"email": "ada@example.com",
			"name": "Ada Lovelace",
			"theme": null,
			"avatar": null,
			"level": 1,
			"avatarUrl": null,
			"createdAt": "2024-01-01T00:00:00.000Z",
			"lastSignInAt": null
		},
		"session": {
			"accessToken": "eyJhbGciOi...",
			"refreshToken": "v1-abc123...",
			"tokenType": "bearer",
			"expiresIn": 3600,
			"expiresAt": 1717236000
		},
		"emailConfirmationRequired": false
	},
	"error": null
}
```

`user` y `session` tienen la misma forma que en el login (§7). La
diferencia está en `emailConfirmationRequired`: si el proyecto exige
confirmar el email, Supabase **no** devuelve sesión (`session: null`) y
este flag lo indica, para que el cliente muestre "revisa tu correo" en
lugar de dar la sesión por hecha.

**Errores:**

| Status | `code`                | Causa                                                                                               |
| ------ | --------------------- | --------------------------------------------------------------------------------------------------- |
| 400    | `BAD_REQUEST`         | Falta un campo, email mal formado, nombre vacío o clave extra                                       |
| 400    | `BAD_REQUEST`         | Contraseña débil, con el mensaje del proveedor (p. ej. `Password should be at least 6 characters.`) |
| 409    | `CONFLICT`            | El email ya está registrado                                                                         |
| 409    | `CONFLICT`            | El nombre ya lo tiene otro piloto (`This name is already taken`)                                    |
| 429    | `TOO_MANY_REQUESTS`   | Rate limit de Supabase                                                                              |
| 503    | `SERVICE_UNAVAILABLE` | Supabase Auth caído                                                                                 |

> A diferencia del login, el 409 **sí** revela que el email existe: no
> hay otra forma de decirle al usuario que inicie sesión en vez de
> registrarse. Es el comportamiento estándar.

---

## 7. `POST /api/auth/login`

Autentica contra Supabase Auth con email **o** nombre de usuario más
contraseña, y devuelve la sesión. Es la única vía de entrada al resto
de la API autenticada.

**Admite — body (JSON), exactamente uno de los dos identificadores:**

| Campo      | Tipo   | Restricciones                                                                                                              | Obligatorio      |
| ---------- | ------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `email`    | string | Formato de email válido. Se normaliza antes: recorta espacios y pasa a minúsculas, así que `"  Ada@Example.COM "` funciona | Sí, si no hay `username` |
| `username` | string | Nombre visible, 1 a 50 caracteres (se compara sin distinguir mayúsculas)                                                   | Sí, si no hay `email`    |
| `password` | string | 1 a 200 caracteres                                                                                                         | Sí               |

Sin ninguno de los dos, o con los dos a la vez: 400. El objeto es
**estricto**: cualquier clave adicional (por ejemplo `role: "admin"`)
provoca 400 en lugar de ignorarse.

```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","password":"secreto"}'
# o con el nombre:
# -d '{"username":"Ada Lovelace","password":"secreto"}'
```

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"user": {
			"id": "11111111-1111-4111-8111-111111111111",
			"email": "ada@example.com",
			"name": "Ada Lovelace",
			"theme": "cyan",
			"avatar": { "shape": "Cube", "eyes": "Slant", "color": "mono" },
			"level": 1,
			"avatarUrl": null,
			"createdAt": "2024-01-01T00:00:00.000Z",
			"lastSignInAt": "2024-06-01T10:00:00.000Z"
		},
		"session": {
			"accessToken": "eyJhbGciOi...",
			"refreshToken": "v1-abc123...",
			"tokenType": "bearer",
			"expiresIn": 3600,
			"expiresAt": 1717236000
		}
	},
	"error": null
}
```

### `data.user` — modelo público de usuario

Definido en `src/models/user.model.ts`.

| Campo          | Tipo              | Significado                                                  |
| -------------- | ----------------- | ------------------------------------------------------------ |
| `id`           | string (UUID)     | Identificador del usuario en Supabase                        |
| `email`        | string            | Email; cadena vacía en usuarios de teléfono                  |
| `name`         | string \| null    | Nombre visible (copia de `user_metadata` en `profiles.name`); null si la cuenta no tiene |
| `theme`        | string \| null    | Tema de la interfaz; null si la cuenta aún no tiene fila     |
| `avatar`       | object \| null    | `{ shape, eyes, color }`; null si no hay avatar              |
| `level`        | entero >= 1       | Nivel del piloto (solo lo sube el servidor); 1 por defecto   |
| `avatarUrl`    | string \| null    | URL pública de la foto; null si usa avatar generado          |
| `createdAt`    | string (ISO 8601) | Fecha de alta                                                |
| `lastSignInAt` | string \| null    | Último acceso; `null` si nunca ha entrado                    |

Este objeto **nunca** incluye metadata de Supabase Auth
(`app_metadata`, `factors`, …): es dato sensible del proveedor y no
sale del servidor. Hay un test que lo garantiza.

### `data.session` — sesión

Definida en `src/models/session.model.ts`.

| Campo          | Tipo   | Significado                                              |
| -------------- | ------ | -------------------------------------------------------- |
| `accessToken`  | string | JWT de acceso. Viajar en `Authorization: Bearer <token>` |
| `refreshToken` | string | Para renovar la sesión. No guardarlo sin cifrar          |
| `tokenType`    | string | Normalmente `bearer`                                     |
| `expiresIn`    | number | Segundos de validez del `accessToken`                    |
| `expiresAt`    | number | Unix timestamp (segundos) de caducidad                   |

`accessToken` caduca en `expiresIn` segundos. **El endpoint de refresco
todavía no existe**: de momento, si caduca, hay que volver a hacer
login.

**Errores:**

Cada fallo de login tiene su propio `code`, para que el frontend pueda
enseñar un mensaje distinto según lo que pasó (sin traducir el texto:
el texto puede cambiar, el código no).

| Status | `code`                | Causa                                          |
| ------ | --------------------- | ---------------------------------------------- |
| 400    | `BAD_REQUEST`         | Falta un campo, email mal formado, clave extra |
| 401    | `INVALID_CREDENTIALS` | Email o nombre o contraseña incorrectos        |
| 403    | `EMAIL_NOT_CONFIRMED` | Email registrado pero sin confirmar            |
| 403    | `ACCOUNT_DISABLED`    | Cuenta deshabilitada por un administrador      |
| 429    | `TOO_MANY_REQUESTS`   | Rate limit de Supabase; reintentar más tarde   |
| 500    | `INTERNAL_ERROR`      | Respuesta incompleta de Supabase o BD caída    |
| 503    | `SERVICE_UNAVAILABLE` | Supabase Auth caído                            |

```json
{
	"success": false,
	"data": null,
	"error": {
		"code": "EMAIL_NOT_CONFIRMED",
		"message": "Confirm your email before signing in"
	}
}
```

> **El 401 es siempre idéntico** exista o no el identificador. Responder
> distinto según el caso permitiría enumerar cuentas registradas. El
> código real que devuelve Supabase solo se escribe en el log del
> servidor.

Ejemplo de 400 con detalle por campo:

```json
{
	"success": false,
	"data": null,
	"error": {
		"code": "BAD_REQUEST",
		"message": "Invalid request data",
		"details": [
			{ "field": "email", "message": "Email is not a valid email address" },
			{ "field": "password", "message": "Password is required" }
		]
	}
}
```

---

## 8. `GET /api/auth/me`

Perfil del portador del token. Sirve para que el cliente valide su
`accessToken` al arrancar la sesión y sepa con quién está.

El token se valida **contra el servidor de Auth**, no solo por firma, así
que un token caducado, falsificado o revocado se rechaza.

**Admite:** ninguna cabecera aparte de la de autenticación.

| Cabecera        | Formato                | Obligatoria |
| --------------- | ---------------------- | ----------- |
| `Authorization` | `Bearer <accessToken>` | Sí          |

El esquema es `Bearer` (admite `bearer` en minúscula). Cualquier otro
esquema, o token vacío, se rechaza.

**Devuelve** (200) — el mismo `data.user` del login:

```json
{
	"success": true,
	"data": {
		"id": "11111111-1111-4111-8111-111111111111",
		"email": "ada@example.com",
		"name": "Ada Lovelace",
		"theme": "cyan",
		"avatar": { "shape": "Cube", "eyes": "Slant", "color": "mono" },
		"level": 1,
		"avatarUrl": null,
		"createdAt": "2024-01-01T00:00:00.000Z",
		"lastSignInAt": "2024-06-01T10:00:00.000Z"
	},
	"error": null
}
```

```bash
curl http://localhost:3000/api/auth/me \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Errores:**

| Status | `code`         | `message`                             | Causa                            |
| ------ | -------------- | ------------------------------------- | -------------------------------- |
| 401    | `UNAUTHORIZED` | `Missing Authorization header`        | No se envió la cabecera          |
| 401    | `UNAUTHORIZED` | `Expected format is "Bearer <token>"` | Esquema distinto de `Bearer`     |
| 401    | `UNAUTHORIZED` | `Invalid or expired token`            | Token caducado, revocado o falso |

---

## 9. `POST /api/auth/logout`

Cierra la sesión revocándola en el servidor de Supabase: llama a su
endpoint `/logout` con el propio token del usuario, así que no hace
falta ninguna clave privilegiada.

**Admite:**

| Cabecera        | Formato                | Obligatoria |
| --------------- | ---------------------- | ----------- |
| `Authorization` | `Bearer <accessToken>` | Sí          |

| Campo (body) | Tipo                                        | Obligatorio |
| ------------ | ------------------------------------------- | ----------- |
| `scope`      | `"local"` \| `"global"` (defecto `"local"`) | No          |

- Sin body se cierra la sesión actual (`local`).
- Con `{ "scope": "global" }` se revocan además todas las demás
  sesiones del usuario (todos los dispositivos).
- El objeto es **estricto**: cualquier clave adicional provoca 400.

```bash
curl -X POST http://localhost:3000/api/auth/logout \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"scope":"global"}'
```

**Devuelve** (200):

```json
{
	"success": true,
	"data": { "loggedOut": true, "scope": "global" },
	"error": null
}
```

> El cliente además debe **descartar los tokens que guardaba**. Un JWT
> sigue siendo válido por firma hasta que caduca, pero Supabase ya no
> lo acepta: `GET /api/auth/me` con ese token responde 401. La ruta no
> pasa por `requireAuth` a propósito: el propio endpoint de logout ya
> valida el token y así se ahorra una llamada de ida y vuelta.

**Errores:**

| Status | `code`                | `message`                                                                            | Causa                                 |
| ------ | --------------------- | ------------------------------------------------------------------------------------ | ------------------------------------- |
| 400    | `BAD_REQUEST`         | `Invalid request data` (+ `details`)                                                 | `scope` desconocido o clave extra     |
| 401    | `UNAUTHORIZED`        | `Missing Authorization header`                                                       | No se envió la cabecera               |
| 401    | `UNAUTHORIZED`        | `Expected format is "Bearer <token>"`                                                | Esquema distinto de `Bearer`          |
| 401    | `UNAUTHORIZED`        | `Session already closed or token invalid`                                            | Token caducado, revocado o ya cerrado |
| 429    | `TOO_MANY_REQUESTS`   | `Too many attempts…` o el mensaje del proveedor (p. ej. `Email rate limit exceeded`) | Rate limit de Supabase                |
| 503    | `SERVICE_UNAVAILABLE` | `The authentication service is unavailable`                                          | Supabase Auth caído                   |

---

## 10. `DELETE /api/auth/account`

Borra la cuenta del portador del token en Supabase Auth. Es
irreversible: el usuario, sus sesiones y su `user_metadata` desaparecen.
También invalida todas las sesiones, así que el cliente debe descartar
sus tokens igual que en el logout.

**Admite:** sin body. El usuario se identifica por su propio token, ya
validado antes de llegar al borrado.

```bash
curl -X DELETE http://localhost:3000/api/auth/account \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Devuelve** (200):

```json
{
	"success": true,
	"data": { "deleted": true, "userId": "33b8726c-…" },
	"error": null
}
```

Es **idempotente**: si la cuenta ya no existía se responde éxito igual,
porque el estado final deseado ya se cumple.

Vale para **cualquier proveedor**: una cuenta creada con Google se borra
por esta misma ruta, con la misma respuesta y las mismas garantías (la
identidad de Google desaparece con el usuario). Si el primer intento
del proveedor falla —GoTrue puede responder `Database error deleting
user` mientras queden referencias—, el backend libera las filas del
piloto en sus tablas (las mismas que borrará la cascada) y **reintenta
una sola vez**; solo entonces traduce el error.

**Errores:**

| Status | `code`                | Causa                                                   |
| ------ | --------------------- | ------------------------------------------------------- |
| 401    | `UNAUTHORIZED`        | Sin cabecera, mal esquema o token inválido (como `/me`) |
| 429    | `TOO_MANY_REQUESTS`   | Rate limit de Supabase                                  |
| 500    | `INTERNAL_ERROR`      | Fallo al borrar (p. ej. service_role mal configurada)   |
| 503    | `SERVICE_UNAVAILABLE` | Supabase Auth caído                                     |

> Requiere `SUPABASE_SERVICE_ROLE_KEY` en el servidor: es la única ruta
> que usa la Admin API (bypass RLS). Sin la key responde 500. La key
> jamás sale del servidor.

---

## 11. `GET /api/auth/settings`

Ajustes guardados del portador del token (`theme` y `avatar`). Sin
body: reutiliza el usuario ya validado, cero llamadas extra al
proveedor. El login y `/me` ya incluyen estos mismos datos, así que
esta ruta sirve para recargarlos desde la página de ajustes.

**Devuelve** (200):

```json
{
	"success": true,
	"data": { "theme": "cyan", "avatar": { "shape": "Cube", "eyes": "Slant", "color": "mono" } },
	"error": null
}
```

En cuentas anteriores a los ajustes, `theme` y `avatar` son `null`: el
frontend cae a sus valores locales (cyan / Cube / Slant / mono).

**Errores:**

| Status | `code`         | Causa                                                   |
| ------ | -------------- | ------------------------------------------------------- |
| 401    | `UNAUTHORIZED` | Sin cabecera, mal esquema o token inválido (como `/me`) |

---

## 12. `PATCH /api/auth/settings`

Guarda `theme` y/o `avatar` en la fila `profiles` del propio usuario
(solo los campos enviados; el resto se conserva). El token autoriza la
operación: nadie puede tocar ajustes ajenos.

**Admite — body (JSON), al menos un campo, objeto estricto:**

| Campo    | Tipo                                                                           | Obligatorio    |
| -------- | ------------------------------------------------------------------------------ | -------------- |
| `theme`  | Uno de `cyan`, `magenta`, `lime`, `amber`, `crimson`, `violet`, `acid`, `mono` | Uno de los dos |
| `avatar` | Objeto completo `{ shape, eyes, color }` (ver valores abajo)                   | Uno de los dos |

Valores de `avatar.shape`: `Circle`, `Cube`, `Pill`, `Hexagon`,
`Hex flat` (con espacio), `Star`, `Heart`, `Flower`, `Sun`, `Diamond`,
`Egg`, `Ghost`. Valores de `avatar.eyes`: `Slant`, `Dots`, `Squares`,
`Almonds`, `Rings`, `Hearts`, `Sparkles`, `Stars`, `Diamonds`. Valores
de `avatar.color`: los mismos 8 de `theme` (es solo el color del
avatar: **no** cambia `theme`). Son los identificadores exactos del
frontend (`src/data/themes.ts`, `src/data/eye.ts`): distinguen
mayúsculas y el avatar debe venir completo. `level` nunca se acepta
por aquí (400): solo lo sube el servidor.

```bash
curl -X PATCH http://localhost:3000/api/auth/settings \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"theme":"violet","avatar":{"shape":"Hex flat","eyes":"Stars","color":"violet"}}'
```

**Devuelve** (200) los ajustes actualizados:

```json
{
	"success": true,
	"data": {
		"theme": "violet",
		"avatar": { "shape": "Hex flat", "eyes": "Stars", "color": "violet" }
	},
	"error": null
}
```

**Errores:**

| Status | `code`                | Causa                                       |
| ------ | --------------------- | ------------------------------------------- |
| 400    | `BAD_REQUEST`         | Body vacío, valor desconocido o clave extra |
| 401    | `UNAUTHORIZED`        | Sin cabecera, mal esquema o token inválido  |
| 429    | `TOO_MANY_REQUESTS`   | Rate limit de Supabase                      |
| 503    | `SERVICE_UNAVAILABLE` | Supabase Auth caído                         |

> "Reducción de movimiento" (`ll.motion`) **no** pasa por aquí: vive
> solo en el frontend y nunca se guarda en el backend.

---

## 13. `GET /api/friends`

Amigos aceptados más solicitudes entrantes y salientes del portador
del token, cada grupo con perfiles completos (`User`). Sin query
params, por convención del repo.

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"friends": [
			{
				"id": "…",
				"email": "grace@example.com",
				"name": "Grace",
				"theme": "violet",
				"avatar": { "shape": "Cube", "eyes": "Slant", "color": "mono" },
				"createdAt": "…",
				"lastSignInAt": "…"
			}
		],
		"incoming": [],
		"outgoing": []
	},
	"error": null
}
```

**Errores:**

| Status | `code`         | Causa                                                   |
| ------ | -------------- | ------------------------------------------------------- |
| 401    | `UNAUTHORIZED` | Sin cabecera, mal esquema o token inválido (como `/me`) |

---

## 14. `GET /api/friends/:userId`

La relación con ese usuario, si existe.

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"friendship": {
			"status": "accepted",
			"createdAt": "2024-01-01T00:00:00.000Z"
		},
		"friend": {
			"id": "…",
			"email": "grace@example.com",
			"name": "Grace",
			"theme": null,
			"avatar": null,
			"createdAt": "…",
			"lastSignInAt": null
		}
	},
	"error": null
}
```

**Errores:**

| Status | `code`         | Causa                                      |
| ------ | -------------- | ------------------------------------------ |
| 400    | `BAD_REQUEST`  | UUID inválido en `:userId`                 |
| 401    | `UNAUTHORIZED` | Sin cabecera, mal esquema o token inválido |
| 404    | `NOT_FOUND`    | Sin relación con ese usuario               |

---

## 15. `POST /api/friends`

Envía una solicitud de amistad. Body JSON estricto con el destinatario.

**Admite:**

| Campo      | Tipo          | Obligatorio |
| ---------- | ------------- | ----------- |
| `friendId` | string (UUID) | Sí          |

```bash
curl -X POST http://localhost:3000/api/friends \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"friendId":"22222222-2222-4222-8222-222222222222"}'
```

**Devuelve:**

| Caso                                | Status | Cuerpo                                              |
| ----------------------------------- | ------ | --------------------------------------------------- |
| Solicitud creada                    | 201    | `{ friendship: { status: "pending", … }, friend }`  |
| Ya existía una entrante → se acepta | 200    | `{ friendship: { status: "accepted", … }, friend }` |

**Errores:**

| Status | `code`         | Causa                                              |
| ------ | -------------- | -------------------------------------------------- |
| 400    | `BAD_REQUEST`  | UUID inválido, clave extra o invitarse a uno mismo |
| 401    | `UNAUTHORIZED` | Sin cabecera, mal esquema o token inválido         |
| 404    | `NOT_FOUND`    | El destinatario no existe                          |
| 409    | `CONFLICT`     | Ya son amigos o la solicitud ya se envió           |

---

## 16. `POST /api/friends/:userId/accept`

Acepta la solicitud **entrante** de ese usuario.

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"friendship": { "status": "accepted", "createdAt": "…" },
		"friend": { "id": "…", "email": "…", "name": "…" }
	},
	"error": null
}
```

**Errores:**

| Status | `code`         | Causa                                                                              |
| ------ | -------------- | ---------------------------------------------------------------------------------- |
| 400    | `BAD_REQUEST`  | UUID inválido en `:userId`                                                         |
| 401    | `UNAUTHORIZED` | Sin cabecera, mal esquema o token inválido                                         |
| 404    | `NOT_FOUND`    | Sin pendiente entrante (tampoco si ya son amigos o la enviaste tú: no revela nada) |

---

## 17. `DELETE /api/friends/:userId`

Rechaza, cancela o deshace la amistad según lo que haya. Sin body.

**Devuelve** (200):

```json
{ "success": true, "data": { "removed": true }, "error": null }
```

Es **idempotente**: sin fila se responde éxito igual. **Errores:**
400 (UUID inválido) y 401; nunca 404.

---

## 18. `GET /api/chat/:userId/messages`

Historial de la conversación con ese usuario, en ascendente y paginado
por cursor. Solo entre amigos aceptados; si no, 404 sin revelar nada.

**Admite — query opcional:**

| Parámetro | Tipo              | Defecto     |
| --------- | ----------------- | ----------- |
| `before`  | string (ISO 8601) | Ahora mismo |
| `limit`   | entero 1–100      | 50          |

```bash
curl "http://localhost:3000/api/chat/22222222-2222-4222-8222-222222222222/messages?limit=20" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"messages": [
			{
				"id": "…",
				"from": "11111111-…",
				"to": "22222222-…",
				"body": "hola",
				"at": "2024-01-01T00:00:00.000Z"
			}
		]
	},
	"error": null
}
```

Con `before` devuelve los anteriores a ese instante (para "cargar
anteriores"). **Errores:** 400 (UUID o query inválidos), 401 y 404
(sin amistad aceptada).

---

## 19. WebSocket `/api/chat`

Chat 1:1 en tiempo real sobre el mismo servidor HTTP (sin puerto
aparte). El token **no** va en la URL: el cliente conecta anónimo y el
primer frame debe ser el `auth` (si no llega en 5 s, cierre `4401`).

```ts
const ws = new WebSocket(
	'wss://transcendence-backend-6pzf.onrender.com/api/chat',
);
ws.send(JSON.stringify({ type: 'auth', token: accessToken }));
ws.send(JSON.stringify({ type: 'send', to: friendId, body: 'hola' }));
```

**Frames cliente → servidor:**

| Frame  | Forma                                                  |
| ------ | ------------------------------------------------------ |
| `auth` | `{ type: "auth", token }` — primero y obligatorio      |
| `send` | `{ type: "send", to: "<uuid>", body: "1–1000 chars" }` |

**Frames servidor → cliente:**

| Frame     | Forma                                                     |
| --------- | --------------------------------------------------------- |
| `sent`    | `{ type: "sent", to, id, at }` — confirmación al emisor   |
| `message` | `{ type: "message", id, from, to, body, at }` — entrante (en grupo, `to` es el grupo) |
| `error`   | `{ type: "error", code }` — la conexión **sigue abierta** |

Códigos de `error`: `BAD_FRAME` (JSON roto o forma inválida),
`UNAUTHORIZED` (token malo), `NOT_FRIENDS` (sin amistad aceptada),
`INTERNAL_ERROR` (fallo al guardar). Solo el `auth` fallido cierra la
conexión (código `4401`); el resto son frames sin cierre.

Notas:

- Solo se puede escribir a **amigos aceptados**; el servidor lo
  comprueba en cada `send`.
- Si el destinatario no está conectado, el mensaje queda guardado y
  se lee con el historial (sin push).
- Heartbeat con ping/pong cada 30 s (Render corta conexiones ociosas):
  el cliente debe reconectar con backoff al cerrarse el socket.
- Una sola instancia en Render: las conexiones viven en memoria. Si
  algún día hay varias, el punto a cambiar es el registro interno
  (`ConnectionRegistry`), no el protocolo.

---

## 20. `GET /api/chat/conversations`

Un resumen por amigo aceptado con su último mensaje (`null` si el
hilo está vacío, sin omitir nunca la fila). Ordenado por recencia,
vacíos al final. Sustituye N llamadas al historial por una sola.

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"conversations": [
			{
				"peer": {
					"id": "…",
					"email": "grace@example.com",
					"name": "Grace",
					"theme": null,
					"avatar": null,
					"createdAt": "…",
					"lastSignInAt": null
				},
				"lastMessage": {
					"id": "…",
					"from": "…",
					"to": "…",
					"body": "hola",
					"at": "…"
				}
			}
		]
	},
	"error": null
}
```

**Errores:** 401; nunca 404 (sin amigos es una lista vacía, no un error).

---

## 21. `GET /api/users`

Busca usuarios por nombre o email para descubrir a quién añadir como
amigo. Se excluye siempre al propio usuario.

**Admite — query:**

| Parámetro | Tipo        | Defecto | Reglas                                        |
| --------- | ----------- | ------- | --------------------------------------------- |
| `search`  | string      | —       | Obligatorio; se recorta, de 2 a 40 caracteres |
| `limit`   | entero 1–50 | 20      | Tope de resultados                            |

```bash
curl "http://localhost:3000/api/users?search=grace&limit=10" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Devuelve** (200) `{ users: User[] }` con la misma forma de usuario
que el resto de la API. **Sin resultados responde 200 con `users:
[]`, nunca 404**: una búsqueda vacía es normal, no un error.

**Errores:** 400 (menos de 2 caracteres o `limit` fuera de rango),
401 y 503.

> Parada intermedia, no la solución final: el nombre vive en el
> `user_metadata` de Auth y la tabla de Auth no lo exponen, así que el
> backend pagina `admin.listUsers` (100 por página) y filtra en
> memoria. Si la base crece, lo correcto es un índice de búsqueda
> propio.

---

## 22. `GET /api/users/:id`

Perfil público de un piloto: identidad de Auth sin correo ni fechas
de sesión, más el perfil de `profiles` (nombre, `theme`, `avatar` con
su `color`, `level` y `avatarUrl`). Sin fila en `profiles` se
devuelven los valores por defecto (nombre del `user_metadata`,
`theme`/`avatar` a null, `level: 1`, `avatarUrl: null`).

```bash
curl http://localhost:3000/api/users/11111111-1111-4111-8111-111111111111 \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"id": "11111111-1111-4111-8111-111111111111",
		"name": "Ada Lovelace",
		"theme": "violet",
		"avatar": { "shape": "Hex flat", "eyes": "Stars", "color": "magenta" },
		"level": 3,
		"avatarUrl": null,
		"createdAt": "2024-01-01T00:00:00.000Z"
	},
	"error": null
}
```

**Errores:** 400 (UUID inválido), 401 y 404 (el piloto no existe).

---

## 23. `PATCH /api/auth/profile`

Cambia el nombre visible y/o el correo del portador del token.

**Admite — body (JSON), al menos un campo, objeto estricto:**

| Campo   | Tipo   | Restricciones                                                                                                                  |
| ------- | ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `name`  | string | 1 a 50 caracteres tras recortar. **Único**: 409 si lo tiene otro piloto (insensible a mayúsculas)                            |
| `email` | string | Formato de email válido; se normaliza a minúsculas. 409 si es de otra cuenta                                                  |

El nombre se escribe en `user_metadata` y en `profiles.name`, en ese
orden. El correo lo cambia el proveedor con su política de
confirmación: si la exige, el correo no se aplica hasta confirmarse y
la respuesta trae `emailConfirmationRequired: true` (el `user`
devuelto conserva el anterior). Cambiar el correo no invalida la
sesión.

```bash
curl -X PATCH http://localhost:3000/api/auth/profile \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Ada L.","email":"nueva@example.com"}'
```

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"user": { "id": "…", "email": "…", "name": "Ada L.", "theme": "…", "avatar": null, "level": 1, "avatarUrl": null, "createdAt": "…", "lastSignInAt": "…" },
		"emailConfirmationRequired": false
	},
	"error": null
}
```

**Errores:** 400 (body vacío, nombre vacío o de más de 50, email
malformado, clave extra), 401, 409 (nombre o email de otro piloto) y
503.

---

## 24. `POST /api/auth/avatar`

Sube (o reemplaza) la foto del portador del token. `multipart/form-data`
con el campo `file`: JPEG, PNG o WebP de 2 MB como máximo. El backend
la guarda en el bucket `avatars` como `<userId>/<uuid>.<ext>` (nunca
con datos del usuario), borra la anterior y responde con la URL
pública, que es estable y cacheable.

```bash
curl -X POST http://localhost:3000/api/auth/avatar \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -F "file=@foto.png;type=image/png"
```

**Devuelve** (200) `{ avatarUrl: "<url pública>" }` y guarda la ruta
en `profiles.avatar_url` (visible en `/me` y en el perfil público).

**Errores:** 400 (sin fichero o MIME no permitido), 401, 413 (más de
2 MB: `Avatar file is too large (max 2 MB)`), 500 (fallo de subida) y
503.

---

## 25. `DELETE /api/auth/avatar`

Quita la foto del portador del token y borra el objeto del bucket.
Idempotente: sin foto se responde éxito igual.

**Devuelve** (200) `{ avatarUrl: null }`.

**Errores:** 401, 500 y 503.

---

## 26. `GET /api/achievements`

Catálogo de logros con el progreso del piloto encima. La respuesta
lleva el catálogo **entero** aunque el piloto no tenga nada (con
`value: 0` donde no hay fila de progreso): eso permite pintar sin
depender de copias locales y hace que un logro nuevo aparezca sin
desplegar nada.

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"achievements": [
			{
				"code": "ACH-001",
				"title": "The Fast and the Furious",
				"description": "Alcanza una velocidad de 1000 / 1500 / 2000.",
				"tiers": [1000, 1500, 2000],
				"unit": "U/S",
				"scope": "global",
				"mode": null,
				"metric": "maxSpeed",
				"value": 1840,
				"updatedAt": "2026-10-27T18:04:11.000Z"
			}
		]
	},
	"error": null
}
```

`updatedAt` solo viaja cuando hay fila de progreso. Sin logros
activos responde 200 con `achievements: []`, nunca 404.

**Errores:** 401.

---

## 27. `POST /api/matches`

Registra la partida del portador del token, actualiza el progreso y
responde con lo desbloqueado **en esta llamada**. Suma los globales
(`max` para `maxSpeed`, suma el resto), guarda la mejor marca en los
de `scope='match'` (solo si el `mode` encaja; `null` = ambos modos) y
recalcula el `level` desde el `totalScore` nuevo con los umbrales de
`LEVEL_THRESHOLDS` (solo sube; el cliente nunca envía el nivel).

**Admite — body (JSON), `mode` obligatorio, el resto opcional (ausente
= 0 salvo `timeMs`):**

| Campo                | Tipo              | Cuándo aplica              |
| -------------------- | ----------------- | -------------------------- |
| `mode`               | `landing` \| `race` | Siempre                   |
| `score`              | number ≥ 0        | Puntuación (y `totalScore`) |
| `maxSpeed`           | number ≥ 0        | Velocidad punta            |
| `avgSpeed`           | number ≥ 0        | Solo `landing`             |
| `distance`           | number ≥ 0        | Kilómetros                 |
| `terrainTons`        | number ≥ 0        | Solo `landing`             |
| `asteroidsDestroyed` | entero ≥ 0        | Solo `race`                |
| `playerHits`         | entero ≥ 0        | Golpes a jugadores         |
| `hitAllPlayers`      | boolean           | Golpeó a todos en la partida |
| `fuel`               | number ≥ 0        | Combustible (no desbloquea; va al leaderboard) |
| `timeMs`             | number > 0        | Duración (obligatorio; no desbloquea) |
| `outcome`            | `landed` \| `hard` \| `crash` | Cómo acabó (opcional; el juego de hoy no lo manda: ver §40) |

```bash
curl -X POST http://localhost:3000/api/matches \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"mode":"landing","score":41200,"maxSpeed":1840,"avgSpeed":468,"distance":12400,"terrainTons":3500,"playerHits":14,"hitAllPlayers":true,"fuel":37.5,"timeMs":84200}'
```

**Devuelve** (201):

```json
{
	"success": true,
	"data": {
		"match": { "id": "…", "recordedAt": "2026-10-27T18:04:11.000Z" },
		"unlocked": [{ "code": "ACH-001", "tier": 2 }]
	},
	"error": null
}
```

`unlocked` lleva solo los niveles recién desbloqueados (`tier` es la
posición 1-based en `tiers`); vacío si la partida no desbloquea nada
(la partida sí se registró).

**Errores:** 400 (`mode` desconocido o cuerpo ilegible), 401 y 503.

Guía paso a paso con ejemplos y buenas prácticas del cliente:
[LEADERBOARD.md](LEADERBOARD.md) §2.

---

## 28. `POST /api/groups`

Crea un grupo con un nombre y al menos otro invitado. El creador
queda incluido siempre y es el **administrador** del grupo: es el único
que puede eliminarlo. Los invitados entran como miembros de una
vez, sin solicitud previa. A diferencia de la amistad, crear un grupo
no exige ninguna relación previa.

**Acepta — objeto:**

```jsonc
{ "name": "Equipo frontend", "memberIds": ["<uuid>", "<uuid>"] }
```

`name` se recorta y admite de 1 a 50 caracteres; `memberIds` es
obligatorio con al menos un UUID válido (el propio se ignora: hace
falta al menos **otro** miembro, si no 400). Cada invitado debe
existir (si no, 404 y no se crea nada).

**Devuelve** (201) el grupo con sus miembros enriquecidos (perfiles
`User` completos) y el `adminId` de quien lo creó:

```json
{
  "id": "<uuid>",
  "name": "Equipo frontend",
  "members": [{ "id": "<uuid>", "email": "…", "name": "…", "theme": "…", "avatar": null }],
  "adminId": "<uuid del creador>",
  "createdAt": "2026-10-15T14:20:00.000Z"
}
```

**Errores:** 400 (`name` vacío o de más de 50 caracteres,
`memberIds` vacío o con UUID inválido, o sin ningún otro miembro),
401, 404 (invitado inexistente) y 503.

## 29. `GET /api/groups`

Lista los grupos donde el usuario es miembro, cada uno con sus
miembros enriquecidos. Un usuario solo ve sus propios grupos; si no
pertenece a ninguno responde 200 con `groups: []`.

**Devuelve** (200) `{ groups: ChatGroup[] }`.

**Errores:** 401 y 503.

## 30. `POST /api/groups/:groupId/members`

Añade un miembro al grupo. Solo un miembro puede invitar; no hace
falta ser administrador para hacerlo. Si el usuario no es miembro
(o el grupo no existe), responde 404 sin revelar cuál de las dos
cosas falla.

**Acepta — objeto:**

```jsonc
{ "userId": "<uuid>" }
```

Si el usuario ya es miembro, la operación es idempotente y devuelve
200 igualmente (no hay 409: volver a invitar no es un error).

Los conectados se enteran por el WebSocket: los miembros del grupo
reciben `{ type: "member_added", groupId, name, userId, addedBy }`
(incluido el que entra, para que abra la conversación sin recargar).
Con una invitación repetida no se manda ningún aviso (ver
[CHAT.md](CHAT.md) §3).

**Devuelve** (200) el grupo completo actualizado (`ChatGroup`).

**Errores:** 400 (UUID inválido en `:groupId` o en `userId`), 401,
404 (no eres miembro, el grupo no existe o el destino no existe) y
503.

## 31. `DELETE /api/groups/:groupId/members/:userId`

Saca a un miembro del grupo. Cualquier miembro puede sacar a
cualquiera, incluido uno mismo: **salir del grupo es esta misma ruta
con tu propio UUID**. Si el usuario no era miembro, responde 200
igualmente (idempotente).

Dos reglas sobre el administrador (quien creó el grupo):

- **Solo el administrador se puede sacar a sí mismo**: si otro miembro
  intenta sacarlo, responde 403 `FORBIDDEN`. Si no, el grupo se
  disolvería sin que su administrador lo hubiera decidido.
- **Si el administrador se va, el grupo se disuelve** (sus mensajes
  caen en cascada): no queda nadie con autoridad para eliminarlo.

Los conectados se enteran por el WebSocket: los miembros del grupo
reciben `{ type: "member_removed", groupId, name, userId, removedBy }`
(el que se va también lo recibe) y, si el grupo se disuelve,
`{ type: "group_deleted", groupId, name }` (ver [CHAT.md](CHAT.md) §3).

**Devuelve** (200) `{ removed: true }`.

**Errores:** 400 (UUID inválido), 401, 403 (quieres sacar al
administrador y no lo eres), 404 (no eres miembro o el grupo no existe)
y 503.

## 32. `GET /api/groups/:groupId/messages`

Historial del grupo en orden cronológico (los más antiguos primero),
con la misma forma que el historial 1:1 pero cada mensaje lleva `to`
con el UUID del grupo.

**Admite — query:**

| Parámetro | Tipo         | Defecto | Reglas             |
| --------- | ------------ | ------- | ------------------ |
| `before`  | ISO datetime | —       | Pagina hacia atrás |
| `limit`   | entero 1–100 | 50      | Tope de mensajes   |

Sin `before` devuelve los últimos `limit`; por dentro se lee en
descendente y se invierte, así el corte cae sobre el final del hilo.

**Devuelve** (200) `{ messages: ChatMessage[] }`.

**Errores:** 400 (`before` no es fecha o `limit` fuera de rango),
401, 404 (no eres miembro o el grupo no existe) y 503.

El tiempo real llega por el mismo WebSocket (§16): el frame `send`
acepta `to` con el UUID del grupo además del UUID de amigo.

---

## 33. `DELETE /api/groups/:groupId`

Elimina el grupo entero: sus mensajes y sus membresías caen en
cascada. **Solo el administrador —quien lo creó— puede hacerlo**:

| Situación                              | Respuesta                |
| -------------------------------------- | ------------------------ |
| Eres el administrador                  | 200 `{ deleted: true }`  |
| Eres miembro pero no el administrador  | 403 `FORBIDDEN`          |
| No eres miembro                        | 404 (no se revela nada)  |
| El grupo no existe                     | 404                      |
| `:groupId` no es un UUID               | 400 `BAD_REQUEST`        |
| Sin cabecera `Authorization`           | 401 `UNAUTHORIZED`       |

La UI solo debe mostrar el botón de borrar al `adminId` del grupo
(`ChatGroup.adminId`).

**Devuelve** (200) `{ deleted: true }`.

Además, los miembros del grupo conectados por WebSocket reciben el
frame `{ type: "group_deleted", groupId, name }` para que cierren la
conversación en la UI (ver [CHAT.md](CHAT.md) §3).

**Errores:** 400, 401, 403, 404 y 503.

---

## 34. Comportamiento transversal

### 404

Cualquier ruta o método no registrado devuelve 404 con el detalle de
qué se pidió:

```json
{
	"success": false,
	"data": null,
	"error": { "code": "NOT_FOUND", "message": "Route not found: GET /no-existe" }
}
```

### Límite de body

Los bodies de más de 100 KB se rechazan **antes de llegar a cualquier
handler**, con 413 `PAYLOAD_TOO_LARGE`:

```json
{
	"success": false,
	"data": null,
	"error": {
		"code": "PAYLOAD_TOO_LARGE",
		"message": "Request body is too large (limit 100kb)"
	}
}
```

Un body que sí cabe pero con el JSON roto devuelve 400 `BAD_REQUEST`
con `message: "Malformed JSON"`.

### CORS

El origen se valida contra la variable `CORS_ORIGIN` (lista separada por
comas; se normalizan espacios y barras finales). Si la variable **no
está definida o está vacía**, se responde con
`Access-Control-Allow-Origin: *` — así funciona en desarrollo, y en
producción hay que fijarla al dominio del frontend.

### Cierre ordenado

El proceso atiende `SIGTERM` y `SIGINT`: deja de aceptar conexiones y
espera a que terminen las peticiones en vuelo antes de salir. Es lo que
permite despliegues sin cortes.

---

## 35. Catálogo de errores

Todos los mensajes que puede devolver la API, con **por qué ocurre**
cada uno. Cada error tiene tres partes:

- `error.code` — estable y programable: es lo que debe consumir el
  cliente para decidir qué hacer.
- `error.message` — para humanos, en inglés, y **puede cambiar sin
  romper nada**. No lo compares en el cliente.
- `error.details` — solo en validaciones (400): lista
  `{ field, message }`.

Las tablas de cada ruta (§4–§33) resumen los errores de esa ruta; este
catálogo es la lista completa y el "por qué" de cada uno.

### Envoltura y middlewares (todas las rutas)

| `code`              | Status | `message`                                  | Por qué ocurre                                                                                     |
| ------------------- | ------ | ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `BAD_REQUEST`       | 400    | `Invalid request data`                     | El body no valida contra el esquema de la ruta: falta un campo, el email no tiene formato o hay una clave extra. `details` dice cuál. |
| `BAD_REQUEST`       | 400    | `Malformed JSON`                           | El body no es JSON parseable.                                                                        |
| `PAYLOAD_TOO_LARGE` | 413    | `Request body is too large (limit 100kb)`   | El body pasa de 100 KB. Se rechaza antes de llegar a cualquier handler.                            |
| `NOT_FOUND`         | 404    | `Route not found: GET /no-existe`          | Ruta o método no registrado. El mensaje incluye método y ruta.                                      |
| `INTERNAL_ERROR`    | 500    | `Internal server error`                    | Error no previsto. Se registra con su stack en el log del servidor y no se filtra nada al cliente.  |

### Autenticación

| `code`                  | Status | `message`                                     | Por qué ocurre                                                                                                                     |
| ----------------------- | ------ | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `INVALID_CREDENTIALS`   | 401    | `Invalid email or password`                   | El email o el nombre no existe **o** la contraseña no cuadra. Supabase devuelve el mismo código para todos los casos y aquí sale idéntico: distinguirlos permitiría enumerar cuentas. |
| `EMAIL_NOT_CONFIRMED`   | 403    | `Confirm your email before signing in`        | La cuenta existe pero el email aún no está confirmado (Supabase: `email_not_confirmed`). Solo aplica si el proyecto activa la confirmación.  |
| `ACCOUNT_DISABLED`      | 403    | `This account is disabled`                    | Un administrador ha deshabilitado la cuenta (Supabase: `user_banned`). No reintentes: no va a pasar.                              |
| `TOO_MANY_REQUESTS`     | 429    | `Too many attempts. Try again later`          | Rate limit de Supabase (demasiados intentos o emails). Esperar y reintentar.                                                      |
| `SERVICE_UNAVAILABLE`   | 503    | `The authentication service is unavailable`   | Supabase Auth no responde o devuelve un 5xx. No es culpa de quien entra: reintentar más tarde.                                      |
| `INTERNAL_ERROR`        | 500    | `Supabase returned an incomplete login response` | Auth respondió sin usuario ni sesión. Es un fallo interno del proveedor.                                                      |
| `UNAUTHORIZED`          | 401    | `Missing Authorization header`                | Ruta protegida sin cabecera `Authorization`.                                                                                        |
| `UNAUTHORIZED`          | 401    | `Expected format is "Bearer <token>"`         | La cabecera existe pero no con el esquema `Bearer <token>`.                                                                       |
| `UNAUTHORIZED`          | 401    | `Invalid or expired token`                   | El token no vale: caducado, revocado o falso. Vuelve a hacer login.                                                               |
| `UNAUTHORIZED`          | 401    | `User not authenticated`                     | La cabecera era válida pero la petición no llegó a autenticarse. Fallo interno: reintenta.                                       |
| `UNAUTHORIZED`          | 401    | `Session already closed or token invalid`     | Logout de una sesión que ya no existe (idempotente, pero se avisa).                                                                |
| `BAD_REQUEST`           | 400    | `Invalid request data`                       | Body de login o registro que no valida (ver `details`).                                                                           |
| `CONFLICT`              | 409    | `This email is already registered`            | Ya hay una cuenta con ese email. **Sí** lo dice: es la única forma de guiar a quien va a registrarse hacia el login.                 |
| `CONFLICT`              | 409    | `This name is already taken`                  | El nombre visible ya lo tiene otro piloto (comparación insensible a mayúsculas). Vale en el registro y en `PATCH /api/auth/profile`. |
| `BAD_REQUEST`           | 400    | *(el del proveedor, p. ej. `Password should be at least 6 characters`)* | El proveedor rechaza el registro: contraseña débil, registro cerrado, etc. Se pasa su mensaje tal cual porque es útil y no sensible. |
| `BAD_REQUEST`           | 400    | `Registration failed`                        | El registro falló sin un código ni un mensaje utilizable.                                                                         |
| `INTERNAL_ERROR`        | 500    | `Supabase returned an incomplete register response` | Auth respondió sin usuario tras el registro.                                                                                |
| `INTERNAL_ERROR`        | 500    | `Account deletion failed`                    | El borrado de la cuenta falló en Supabase (cualquier error que no sea 404 ni rate limit).                                          |
| `BAD_REQUEST`           | 400    | `Logout failed`                              | El endpoint de logout de Supabase devolvió un estado inesperado.                                                                  |
| `INTERNAL_ERROR`        | 500    | `Service configuration error`                | Falta `SUPABASE_SERVICE_ROLE_KEY` en el servidor. **No es culpa del cliente** y no se dice qué falta.                                |

### Amigos

| `code`            | Status | `message`                                     | Por qué ocurre                                                                                              |
| ----------------- | ------ | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `BAD_REQUEST`     | 400    | `You cannot send a friend request to yourself` | `friendId` es tu propio id.                                                                                 |
| `CONFLICT`        | 409    | `You are already friends with this user`      | Ya sois amigos: no hay nada que solicitar.                                                                  |
| `CONFLICT`        | 409    | `Friend request already sent`                 | Ya enviaste una solicitud pendiente a ese usuario y aún no la ha aceptado.                                  |
| `NOT_FOUND`       | 404    | `No friendship with this user`                | No existe ninguna relación con esa persona (ni siquiera una solicitud pendiente).                          |
| `NOT_FOUND`       | 404    | `No pending friend request from this user`    | Intentas aceptar una solicitud que no existe o que no va hacia ti.                                          |
| `NOT_FOUND`       | 404    | `User not found`                              | El usuario destino no existe en Supabase Auth. Se usa también al invitar a alguien a un grupo.               |
| `INTERNAL_ERROR`  | 500    | `Could not resolve friend profile`            | No se pudo leer el perfil de un usuario que sí existe: fallo del proveedor.                                 |
| `INTERNAL_ERROR`  | 500    | `Friends are unavailable`                     | Fallo de la base de datos al leer o escribir la tabla de amistades.                                               |
| `INTERNAL_ERROR`  | 500    | `Supabase returned an empty friendship row`   | La escritura de la amistad no devolvió fila.                                                                |
| `SERVICE_UNAVAILABLE` | 503 | `The authentication service is unavailable`   | Supabase no responde.                                                                                        |

### Grupos

| `code`           | Status | `message`                                    | Por qué ocurre                                                                                                  |
| ---------------- | ------ | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `BAD_REQUEST`    | 400    | `Invite at least one other member`           | Un grupo se crea con al menos otra persona: el creador solo no es un grupo.                                    |
| `NOT_FOUND`      | 404    | `Group not found`                            | El grupo no existe **o** no eres miembro. Es el mismo 404 en ambos casos a propósito: no se revela si el grupo existe. |
| `FORBIDDEN`      | 403    | `Only the group admin can delete the group`  | No eres el creador del grupo (su administrador). Es el único que puede eliminarlo.                             |
| `FORBIDDEN`      | 403    | `Only the group admin can remove the admin`  | Intentas sacar al administrador del grupo sin serlo él. Si se pudiera, el grupo se disolvería sin su consentimiento. |
| `INTERNAL_ERROR` | 500    | `Groups are unavailable`                     | Fallo de la base de datos al leer o escribir la tabla de grupos.                                                      |
| `INTERNAL_ERROR` | 500    | `Supabase returned an empty group row`       | La escritura del grupo no devolvió fila.                                                                      |

### Chat (historial 1:1)

| `code`            | Status | `message`                            | Por qué ocurre                                                                                    |
| ----------------- | ------ | ------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `NOT_FOUND`       | 404    | `No friendship with this user`       | El historial 1:1 solo existe entre amigos aceptados. Sin amistad, tampoco se revela si el otro existe. |
| `INTERNAL_ERROR`  | 500    | `Chat is unavailable`                 | Fallo de la base de datos al leer o escribir mensajes.                                                     |
| `INTERNAL_ERROR`  | 500    | `Supabase returned an empty message row` | El INSERT del mensaje no devolvió fila.                                                           |
| `SERVICE_UNAVAILABLE` | 503 | `The authentication service is unavailable` | Supabase no responde.                                                                            |

### Usuarios, ajustes y salud

| `code`                | Status | `message`                                   | Por qué ocurre                                                                          |
| --------------------- | ------ | ------------------------------------------- | --------------------------------------------------------------------------------------- |
| `SERVICE_UNAVAILABLE` | 503    | `The authentication service is unavailable`  | El listado de usuarios de Supabase falló (búsqueda de amigos).                           |
| `SERVICE_UNAVAILABLE` | 503    | `Supabase is unreachable`                    | El health check no pudo comprobar Supabase: `GET /health/ready` responde 503.             |
| `INTERNAL_ERROR`      | 500    | `User settings are unavailable`              | Fallo de la base de datos al leer o guardar los ajustes del usuario.                             |
| `INTERNAL_ERROR`      | 500    | `Supabase returned an empty settings row`    | El guardado de ajustes no devolvió fila.                                                 |
| `INTERNAL_ERROR`      | 500    | `Profile update failed`                      | El cambio de nombre o email falló en el proveedor tras validar.                                               |
| `INTERNAL_ERROR`      | 500    | `Supabase returned an empty profile row`     | La escritura del perfil no devolvió fila.                                                                  |
| `INTERNAL_ERROR`      | 500    | `Avatar upload failed`                       | La subida al bucket `avatars` falló. Aplica también la nota de Storage de `DEPLOY.md` §2.                     |
| `BAD_REQUEST`         | 400    | `Avatar file is required (JPEG, PNG or WebP)` | `POST /api/auth/avatar` sin campo `file` o con un MIME no permitido.                                       |
| `BAD_REQUEST`         | 400    | `Invalid avatar upload`                      | La subida multipart falló antes de procesarse.                                                             |
| `PAYLOAD_TOO_LARGE`   | 413    | `Avatar file is too large (max 2 MB)`        | La foto pasa de 2 MB. Comprimir en el cliente antes de enviar.                                             |
| `NOT_FOUND`           | 404    | `User not found`                             | `GET /api/users/:id` con un UUID que no es de ningún piloto.                                                |

### Errores del WebSocket

El chat por socket **no** usa el sobre HTTP: manda frames
`{ type: "error", code }` sin mensaje (el por qué está en [CHAT.md](CHAT.md) §3).

| `code`           | Por qué ocurre                                                                  |
| ---------------- | ------------------------------------------------------------------------------- |
| `BAD_FRAME`      | El frame no es JSON válido o no tiene la forma esperada. La conexión **sigue abierta**. |
| `UNAUTHORIZED`   | El token del frame `auth` no vale; además se cierra el socket con `4401`.        |
| `NOT_FRIENDS`    | No hay amistad aceptada con el destino (ni pertenencia en un grupo). No se guardó nada. |
| `INTERNAL_ERROR` | Falló el guardado del mensaje o la entrega. Se puede reintentar.                  |

---

## 36. Modelos

Viven en `src/models/` y son la fuente de verdad del contrato. Cada uno
es un esquema Zod que valida y genera su tipo a la vez (`z.infer`), así
que tipo y validación no pueden desincronizarse.

| Archivo               | Qué define                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `user.model.ts`       | `userSchema` / `User` (+ `level`, `avatarUrl`), `publicUserSchema` / `PublicUser` (perfil público sin email ni sesiones), `userIdParamSchema` |
| `session.model.ts`    | `sessionSchema` / `Session` — tokens y caducidad                                                                               |
| `auth.model.ts`       | login (email **o** `username`), register, logout y `updateProfileSchema` / `UpdateProfileResponse` (`PATCH /api/auth/profile`) |
| `friendship.model.ts` | `addFriendSchema`, `friendIdParamSchema`, `friendshipStatusSchema` / `Friendship`, `FriendsListResponse`, `FriendshipResponse` |
| `chat.model.ts`       | frames `auth`/`send` (`to`: amigo o grupo), `chatHistoryQuerySchema` / `ChatMessage`, `ChatHistoryResponse`, `Conversation`, `ConversationsResponse` |     |
| `group.model.ts`      | `createGroupSchema` (`name` 1–50, `memberIds` ≥1), `groupIdParamSchema`, `addMemberSchema` / `ChatGroup` (miembros `User[]`, `adminId`), `GroupListResponse`, `CreateGroupRequest`, `AddMemberRequest`, `RemoveMemberResponse`, `DeleteGroupResponse` |
| `settings.model.ts`   | `themeSchema`, `avatarSchema` (`shape`, `eyes`, **`color`**), `updateSettingsSchema` / `Theme`, `Avatar`, `UserSettings`       |
| `achievement.model.ts` | `matchModeSchema`, `recordMatchSchema`, `AchievementWithProgress`, `UnlockedTier`, `RecordMatchResponse` — catálogo y partidas |
| `leaderboard.model.ts` | `leaderboardQuerySchema` (metric, mode, period, from/to, scope, limit, offset), `LEADERBOARD_METRICS` / `LEADERBOARD_PERIODS` / `LEADERBOARD_SCOPES`, `LeaderboardEntry`, `LeaderboardResponse` — ranking |

El `User` incluye `name` (copia de `user_metadata` en
`profiles.name`) más `theme`, `avatar` (con `color`), `level` y
`avatarUrl` (en la tabla `profiles`; nulos o `1` si la cuenta aún no
tiene fila). El login los devuelve sin peticiones extra del cliente.
El `PublicUser` es lo mismo sin `email` ni `lastSignInAt`.

Para añadir un campo al perfil se toca el modelo, no la ruta.

---

## 37. Cómo añadir una ruta nueva

1. **Modelo** en `src/models/`: esquema Zod + tipo. Si acepta datos de
   entrada, ese esquema es también su validación.
2. **Lógica** en `src/<dominio>/<dominio>.service.ts`. Para fallar, lanza
   `ApiError` con uno de los códigos de §2.
3. **Ruta** en `src/<dominio>/<dominio>.routes.ts`: valida con
   `parseOrThrow(schema, req.body)` (o `req.body ?? {}` si el body es
   opcional) y responde con `sendOk(res, dato)`. Envoltura en
   `asyncHandler`; si necesita token, protégela con `requireAuth()` o
   extrae el token con `parseBearerToken()` cuando sea el propio
   proveedor quien lo valide (como hace el logout).
4. **Montaje** del router en `src/routes.ts` bajo `/api`.
5. **Tests** en `<dominio>.routes.spec.ts` con el cliente de
   `src/testing/api.client.ts`, mockeando
   `src/supabase/supabase.client` para no salir a la red (plantillas en
   [TESTS.md](TESTS.md)). Luego actualiza el §1 de este documento.

---

## 38. `GET /api/leaderboard`

Ranking de los pilotos calculado **en vivo** sobre `matches`, con
filtros de métrica, modo, periodo y alcance. Se ejecuta con
`service_role` (la RLS solo deja leer las partidas propias) y devuelve
**solo agregados públicos**: posición, valor, nº de partidas, nombre,
nivel y avatar — nunca una partida individual de otro piloto.

La guía completa (semántica de cada filtro, recetas y flujo del
frontend) está en [LEADERBOARD.md](LEADERBOARD.md).

**Admite — query string, todo opcional:**

| Parámetro | Valores                                   | Defecto  | Notas                                             |
| --------- | ----------------------------------------- | -------- | ------------------------------------------------- |
| `metric`  | `score`, `bestScore`, `distance`, `terrainTons`, `playerHits`, `asteroidsDestroyed`, `maxSpeed`, `avgSpeed`, `fuel`, `timeMs`, `matchesPlayed` | `score` | Ver tabla de agregaciones abajo |
| `mode`    | `all` \| `landing` \| `race`              | `all`    | Filtra partidas por modo                          |
| `period`  | `all` \| `day` \| `week` \| `month`       | `all`    | Ventana rodante: 24 h / 7 d / 30 d desde ahora    |
| `from`    | ISO (`2026-12-01` o datetime)             | —        | Límite inferior **inclusivo**                     |
| `to`      | ISO                                       | —        | Límite superior **exclusivo**                     |
| `scope`   | `all` \| `friends`                        | `all`    | `friends` = amistades aceptadas **+ yo**           |
| `limit`   | entero 1–100                              | `50`     | Tamaño de página                                  |
| `offset`  | entero 0–100000                           | `0`      | Desplazamiento                                    |

Exclusiones (si se rompen → `400`): `period` no se puede combinar con
`from`/`to`, y `from` debe ser anterior a `to`.

**Agregación de cada `metric`:**

| `metric`             | Regla                    |
| -------------------- | ------------------------ |
| `score`              | suma (es el `totalScore`)|
| `bestScore`          | máximo de `score`        |
| `distance`, `terrainTons`, `playerHits`, `asteroidsDestroyed`, `fuel`, `timeMs` | suma |
| `maxSpeed`, `avgSpeed` | máximo (mejor marca)   |
| `matchesPlayed`      | recuento de partidas     |

```bash
curl -H "Authorization: Bearer $ACCESS_TOKEN" \
  "http://localhost:3000/api/leaderboard?metric=bestScore&mode=race&period=month&limit=10"
```

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"entries": [
			{
				"rank": 1,
				"pilot": {
					"id": "22222222-2222-4222-8222-222222222222",
					"name": "Bravo",
					"level": 5,
					"avatar": { "shape": "Hex flat", "eyes": "Stars", "color": "violet" },
					"avatarUrl": null
				},
				"value": 150000,
				"matchesPlayed": 12
			}
		],
		"total": 37,
		"limit": 10,
		"offset": 0,
		"filters": {
			"metric": "bestScore",
			"mode": "race",
			"period": "month",
			"from": null,
			"to": null,
			"scope": "all"
		},
		"me": { "rank": 7, "value": 41200, "matchesPlayed": 3 }
	},
	"error": null
}
```

Detalles del contrato:

- **Empates**: mismo `value` → misma posición, con sistema 1, 1, 3; el
  desempate visual es nombre ascendente (`null` al final) y luego `id`,
  para que la paginación sea estable.
- **`total`** es el nº de pilotos con estos filtros (para el paginador);
  con `offset` fuera de rango `entries` viene vacío pero `total` y `me`
  siguen correctos.
- **`me`** es tu posición en el ranking **completo** aunque no salgas en
  la página; `null` si no tienes partidas que compute.
- Piloto sin fila en `profiles`: `name: null`, `avatar: null`,
  `avatarUrl: null`, `level: 1`.
- `filters` es el eco de lo pedido (`from`/`to` normalizados a UTC;
  `null` cuando se usó `period`).

**Errores:** 400 (métrica/valores de query inválidos, `limit` fuera de
rango, `period` + `from`/`to`, `from` ≥ `to`, fecha ilegible) · 401 ·
503.

---

## 39. `GET /api/matches`

El historial de partidas del **portador del token** (nunca las de otro:
lo impone la RLS), de la más nueva a la más vieja.

**Admite — query:** `limit` (1–50, por defecto 10) y `offset` (≥ 0,
por defecto 0).

```bash
curl "http://localhost:3000/api/matches?limit=10&offset=0" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**Devuelve** (200):

```json
{
	"success": true,
	"data": {
		"entries": [
			{
				"id": "…",
				"mode": "landing",
				"score": 140,
				"timeMs": 5000,
				"outcome": "landed",
				"recordedAt": "2026-12-16T18:04:11.000Z"
			}
		],
		"total": 21,
		"landed": 12,
		"best": 1550,
		"limit": 10,
		"offset": 0
	},
	"error": null
}
```

`total` cuenta todas las partidas del piloto, no solo las de la página;
`landed`, las que acabaron en aterrizaje limpio (`outcome = landed`).
`best` es la mejor puntuación en **una sola** partida (`null` sin
partidas). `outcome` es `null` en las partidas sin resultado apuntado.

**Errores:** 400 (`limit`/`offset` fuera de rango), 401 y 503.

---

## 40. `PATCH /api/matches/:id/outcome`

Apunta cómo acabó una partida del portador: `landed` (aterrizaje),
`hard` (aterrizaje duro) o `crash` (explosión). Existe porque el juego
no lo manda en el `POST`: la web lo sabe al acabar (evento
`moonlander:match-result`) y lo apunta con el id que le llega en
`moonlander:match-saved`.

Solo una vez: repetir el **mismo** resultado responde 200; otro
distinto, 409. La partida de otro piloto responde 404 (como si no
existiera) y no se toca.

**Admite — body (JSON):** `{ "outcome": "landed" | "hard" | "crash" }`.

```bash
curl -X PATCH http://localhost:3000/api/matches/$MATCH_ID/outcome \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"outcome":"crash"}'
```

**Devuelve** (200):

```json
{
	"success": true,
	"data": { "match": { "id": "…", "outcome": "crash" } },
	"error": null
}
```

**Errores:** 400 (`id` que no es UUID o `outcome` desconocido), 401,
404 (no existe o no es tuya), 409 (ya tenía otro resultado) y 503.

## 41. WebSocket `/api/race` — carrera multijugador

> Guía completa del subsistema (árbitro, invitados, logros,
> problemas típicos): [docs/RACE.md](RACE.md). Aquí va el contrato.

Carrera de 2 pilotos sobre el mismo terreno (misma semilla). El
servidor es el árbitro (`src/race/race.rooms.ts`, en memoria) y habla
por frames JSON en `ws://…/api/race`. La guía completa de la
característica (flujo web, Unity, invitados, logros) vive en el repo
frontend: `docs/MULTIPLAYER.md`. Aquí va el contrato del cable.

**Conexión.** Primer frame obligatorio en <5 s, con una de dos formas:

```json
{ "type": "auth", "token": "<access token de Supabase>" }
{ "type": "auth", "guest": { "id": "<id de pestaña>", "name": "Ada" } }
```

Sin cuenta se entra como **invitado**: el servidor usa
`guest:<id>` como jugador (sin persistencia: nada se guarda y no
desbloquea logros). Token inválido o frame tardío → cierre `4401`.
`GET /api/race/token` (Bearer) devuelve `{ token }` para quien lo
necesite; la web usa su propio puente de Next porque la cookie no
viaja cross-site en producción.

**Cliente → servidor:** `create` (sala con código de 6) · `join`
(`code`) · `queue` (aleatorio) · `progress`
(`landings,x,y,state,thrust?,angle?`, ~4 Hz) · `landed` · `crash` ·
`ready` (Unity listo) · `spectate` (`code`) · `ping`.

**Servidor → cliente:** `created{code}` · `joined{code,opponent}` ·
`queued` · `start{code,seed,you,opponent}` · `go` (ambos listos) ·
`rival{landings,x,y,state,playerId,thrust?,angle?}` ·
`ended{result:win|lose|draw,reason,unlocked:[{code,tier,title}]}` ·
`queue-status{waiting,online}` · `error{code}` · `pong`. Los
jugadores viajan como `{id,name,guest,avatarUrl}`.

**Reglas del árbitro (resumen):** explotar es derrota si el rival
aterrizó limpio ≥1 vez; si los dos explotan (o el rival nunca
aterrizó), empate; desconexión/inactividad >10 s sigue el mismo árbol
con empate directo si el rival va a 0; a los 5 min decide el conteo
de aterrizajes limpios. El detalle está en `MULTIPLAYER.md` §1.

**Logros:** al cerrar la sala, el resultado alimenta ACH-010…013
(`racePlayed`, `raceWins`, `raceDraws`, `raceCleanLandings`, `raceHits` ACH-006/007) vía
`recordRaceProgress()` solo para pilotos con cuenta; lo desbloqueado
viaja en `ended.unlocked`. Errores de protocolo:
`bad-frame|unauthorized|invalid-code|room-not-found|room-full|already-in-room|not-in-room|rival-left|server-error`.

> Ojo al desplegar: chat (`/api/chat`) y carrera (`/api/race`) comparten
> servidor HTTP con el patrón `noServer` + guardia. Cada gateway con
> `{server,path}` abortaría los upgrades del otro (400 / "Invalid
> frame header"); hay test de coexistencia.

---

## 42. Auth con Google, lookup y recuperación

Complemento de §6–§8. El detalle de proveedores y configuración vive
en [`GOOGLE_AUTH.md`](GOOGLE_AUTH.md) y
[`PASSWORD_RECOVERY.md`](PASSWORD_RECOVERY.md); aquí queda el contrato.

### 42.1 `POST /api/auth/lookup`

Body `{ identifier }` (correo o nombre, 1–254). Responde 200
`{ exists }` para que el login en dos pasos pida la contraseña o abra
el alta. Lleva límite de peticiones (429) porque revela si una cuenta
existe.

### 42.2 `POST /api/auth/google`

Body `{ idToken, name? }` (el `credential` de Google Identity
Services). Responde 200 `{ user, session }` igual que el login.
401 si el token de Google no vale; 503 si el proveedor no está
activado en Supabase. El `name` opcional fija el nombre visible en la
primera entrada.

### 42.3 `GET /api/auth/google/url?redirectTo=<url>`

Flujo redirect clásico: responde 200 `{ url }` de consentimiento.
El frontend redirige allí y Supabase devuelve al `redirectTo` con la
sesión. Sin `redirectTo` se usa la Site URL del proyecto.

### 42.4 `POST /api/auth/password/recover`

Body `{ email, redirectTo? }`. Responde **siempre 200**
`{ sent: true }`, exista o no la cuenta (anti-enumeración). 429 con
rate limit; 503 si el proveedor de email no responde. El
`redirectTo` debe estar en las Redirect URLs de Supabase.

### 42.5 `POST /api/auth/password/reset`

Body `{ token, newPassword }`: el token es el `access_token` del
fragmento `#access_token=…&type=recovery` del enlace, y la contraseña
nueva sigue la política del registro. Responde 200 `{ reset: true }`
y revoca además todas las demás sesiones del usuario. 401 si el
token no vale o caducó.
