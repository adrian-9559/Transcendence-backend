# API — contrato HTTP

Base: `http://localhost:3000`. Formato JSON.

## 1. Envoltura de respuesta

Toda respuesta (éxito o error) tiene las mismas tres claves, para que
el cliente nunca tenga que adivinar la forma:

```jsonc
// éxito
{ "success": true, "data": { }, "error": null }

// error
{
  "success": false,
  "data": null,
  "error": { "code": "UNAUTHORIZED", "message": "Invalid credentials", "details": [] }
}
```

`code` es estable y programable; `message` es para humanos y puede
cambiar. `details` solo aparece en errores de validación (400) y lista
`{ field, message }` por campo.

> **Convención:** todo texto que sale del servidor hacia el cliente va en
> inglés (mensajes de error, validaciones y logs). Los comentarios del
> código y esta documentación siguen en español. `code` nunca se
> traduce: es un identificador para el cliente.

| `code`               | Status | Cuándo                                        |
| -------------------- | ------ | ---------------------------------------------- |
| `BAD_REQUEST`        | 400    | Body/query inválido o JSON malformado         |
| `UNAUTHORIZED`       | 401    | Credenciales o token inválidos/vencidos       |
| `FORBIDDEN`          | 403    | Identidad válida pero sin permiso             |
| `NOT_FOUND`          | 404    | Ruta inexistente                              |
| `TOO_MANY_REQUESTS`  | 429    | Rate limit (login)                            |
| `INTERNAL_ERROR`     | 500    | Fallo nuestro; nunca se filtra el detalle     |
| `SERVICE_UNAVAILABLE`| 503    | Supabase no responde                          |

## 2. Rutas

| Método | Ruta             | Auth | Descripción                            |
| ------ | ---------------- | ---- | -------------------------------------- |
| `GET`  | `/`              | —    | Identidad y versión de la API          |
| `GET`  | `/health`        | —    | Liveness: la app está viva (sin dependencias) |
| `GET`  | `/health/ready`  | —    | Readiness: vida de la API + conectividad Supabase |
| `POST` | `/api/auth/login`| —    | Login con email y contraseña           |
| `GET`  | `/api/auth/me`   | Bearer| Perfil del portador del token          |

Lo que cuelgue de `/api` es el contrato versionado; lo que no, no.

## 3. `POST /api/auth/login`

Autentica contra Supabase Auth. El email se normaliza (recorta
espacios y pasa a minúsculas) antes de validarse.

```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","password":"secreto"}'
```

```json
{
  "success": true,
  "data": {
    "user": {
      "id": "11111111-1111-4111-8111-111111111111",
      "email": "ada@example.com",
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

`user` es el **modelo público** (`src/models/user.model.ts`): nunca
incluye metadata de Supabase Auth. `accessToken` caduca en
`expiresIn` segundos; el cliente debe refrescarlo con el
`refreshToken` (endpoint pendiente).

### Errores

| Status | `code`                | Causa                                        |
| ------ | --------------------- | -------------------------------------------- |
| 400    | `BAD_REQUEST`         | Falta un campo, email mal formado, campo extra |
| 401    | `UNAUTHORIZED`        | Credenciales incorrectas, email inexistente  |
| 403    | `FORBIDDEN`           | Email sin confirmar                          |
| 429    | `TOO_MANY_REQUESTS`   | Demasiados intentos                          |
| 503    | `SERVICE_UNAVAILABLE` | Supabase Auth caído                          |

**El 401 es siempre el mismo**, exista o no el email: responder distinto
permitiría enumerar cuentas. El código real de Supabase solo se registra
en el log del servidor.

## 4. `GET /api/auth/me`

Devuelve el modelo público del portador del token. El token se valida
contra el servidor de Auth, no solo por firma, así que un token
caducado o revocado se rechaza.

```bash
curl http://localhost:3000/api/auth/me \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

Sin cabecera o con un esquema distinto de `Bearer` → 401.

## 5. Modelos

Viven en `src/models/` y son la fuente de verdad del contrato:

| Archivo              | Qué define                                       |
| -------------------- | ------------------------------------------------ |
| `user.model.ts`      | `userSchema` / `User` — perfil público           |
| `session.model.ts`   | `sessionSchema` / `Session` — tokens y caducidad |
| `auth.model.ts`      | `loginRequestSchema` / `LoginRequest` / `LoginResponse` |

Cada esquema es Zod: valida a la vez. `z.infer` genera el tipo, así que
el tipo y la validación no pueden desincronizarse. Para añadir un campo
al perfil se toca el modelo, no el controlador.

## 6. Añadir un endpoint

1. Modelo en `src/models/` (esquema Zod + tipo).
2. Lógica en `src/<dominio>/<dominio>.service.ts`; lanza `ApiError` con
   un código de la tabla de §1.
3. Ruta en `src/<dominio>/<dominio>.routes.ts`: valida con
   `parseOrThrow`, responde con `sendOk`.
4. Montea el router en `src/routes.ts` bajo `/api`.
5. Test en `<dominio>.routes.spec.ts` con el cliente de `src/testing/`.
