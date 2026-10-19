# Routes API — catálogo de rutas

Índice rápido de todas las rutas del backend. Para el contrato completo
de cada una (tablas de campos, ejemplos y errores), ver [API.md](API.md);
para la guía de integración del frontend, ver [AUTH.md](AUTH.md).

Base local: `http://localhost:3000` · Producción:
<https://transcendence-backend-6pzf.onrender.com>

| #   | Método   | Ruta                          | Auth   | Descripción                          |
| --- | -------- | ----------------------------- | ------ | ------------------------------------ |
| 1   | `GET`    | `/`                           | —      | Identidad y versión de la API        |
| 2   | `GET`    | `/health`                     | —      | Liveness: la app está viva           |
| 3   | `GET`    | `/health/ready`               | —      | Readiness: ¿responde Supabase?       |
| 4   | `POST`   | `/api/auth/register`          | —      | Crear cuenta                         |
| 5   | `POST`   | `/api/auth/login`             | —      | Autenticar y obtener sesión          |
| 6   | `GET`    | `/api/auth/me`                | Bearer | Perfil del portador del token        |
| 7   | `POST`   | `/api/auth/logout`            | Bearer | Revocar la sesión                    |
| 8   | `DELETE` | `/api/auth/account`           | Bearer | Borrar la cuenta (irreversible)      |
| 9   | `GET`    | `/api/auth/settings`          | Bearer | Leer los ajustes guardados           |
| 10  | `PATCH`  | `/api/auth/settings`          | Bearer | Guardar theme y/o avatar             |
| 11  | `GET`    | `/api/friends`                | Bearer | Amigos, entrantes y salientes        |
| 12  | `GET`    | `/api/friends/:userId`        | Bearer | Relación con ese usuario             |
| 13  | `POST`   | `/api/friends`                | Bearer | Enviar solicitud de amistad          |
| 14  | `POST`   | `/api/friends/:userId/accept` | Bearer | Aceptar solicitud entrante           |
| 15  | `DELETE` | `/api/friends/:userId`        | Bearer | Rechazar, cancelar o desfacer        |
| 16  | `GET`    | `/api/chat/:userId/messages`  | Bearer | Historial de la conversación         |
| 17  | `WS`     | `/api/chat`                   | Bearer | Chat 1:1 en tiempo real              |
| 18  | `GET`    | `/api/chat/conversations`     | Bearer | Resumen por amigo con último mensaje |
| 19  | `GET`    | `/api/users`                  | Bearer | Buscar usuarios por nombre o email   |
| 20  | `POST`   | `/api/groups`                 | Bearer | Crear grupo con invitados            |
| 21  | `GET`    | `/api/groups`                 | Bearer | Mis grupos con sus miembros          |
| 22  | `POST`   | `/api/groups/:groupId/members` | Bearer | Añadir un miembro                   |
| 23  | `DELETE` | `/api/groups/:groupId/members/:userId` | Bearer | Sacar a un miembro (o salir) |
| 24  | `GET`    | `/api/groups/:groupId/messages` | Bearer | Historial del grupo                |
| 25  | `DELETE` | `/api/groups/:groupId`   | Bearer | Eliminar el grupo (solo el admin)  |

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
→ `400 BAD_REQUEST` · `401 INVALID_CREDENTIALS` (genérico, no revela si el email existe) · `403 EMAIL_NOT_CONFIRMED` (email sin confirmar) · `403 ACCOUNT_DISABLED` (cuenta deshabilitada) · `429` · `500` · `503`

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

## 11. `GET /api/friends`

Amigos aceptados más solicitudes entrantes y salientes, con perfiles
completos. Sin query params.

→ `200 { success, data: { friends, incoming, outgoing }, error: null }`
→ `401 UNAUTHORIZED`

## 12. `GET /api/friends/:userId`

La relación con ese usuario, si existe.

→ `200 { success, data: { friendship: { status, createdAt }, friend }, error: null }`
→ `400 BAD_REQUEST` (UUID inválido) · `401` · `404 NOT_FOUND` (sin relación)

## 13. `POST /api/friends`

Envía una solicitud (`{ "friendId": "<uuid>" }`, objeto estricto).

→ `201` al crearla · `200` si ya había una entrante y se acepta
→ `400` (UUID inválido, clave extra, a uno mismo) · `401` · `404` (destino inexistente) · `409` (ya amigos o ya enviada)

## 14. `POST /api/friends/:userId/accept`

Acepta la solicitud entrante de ese usuario.

→ `200 { success, data: { friendship: { status: "accepted", … }, friend }, error: null }`
→ `400` · `401` · `404` (sin pendiente entrante: no revela nada)

## 15. `DELETE /api/friends/:userId`

Rechaza, cancela o deshace la amistad. Idempotente: sin fila, éxito.

→ `200 { success, data: { removed: true }, error: null }`
→ `400` · `401`; nunca 404

## 16. `GET /api/chat/:userId/messages`

Historial con ese usuario en ascendente, paginado por cursor
(`?before=<iso>&limit=1–100`, defecto 50 últimos). Solo entre amigos
aceptados.

→ `200 { success, data: { messages: [{ id, from, to, body, at }] }, error: null }`
→ `400` (UUID o query inválidos) · `401` · `404` (sin amistad aceptada)

## 17. WebSocket `/api/chat`

Mismo servidor HTTP, upgrade a `/api/chat`. El token **no** va en la
URL: el primer frame debe ser `{ "type": "auth", "token": "…" }`
(sin él en 5 s, cierre `4401`).

→ Cliente: `{ type: "send", to: "<uuid>", body: "1–1000 chars" }`
(`to`: UUID de amigo aceptado o de grupo donde se es miembro)
→ Servidor: `{ type: "sent", … }` (confirmación), `{ type: "message", … }`
(entrante; en grupo el `to` es el UUID del grupo), `{ type: "error", code }` (`BAD_FRAME`, `UNAUTHORIZED`,
`NOT_FRIENDS`, `INTERNAL_ERROR`; sin cierre salvo auth fallido).
→ Solo a amigos aceptados o a miembros del grupo; offline queda
guardado para el historial.

## 18. `GET /api/chat/conversations`

Resumen por amigo aceptado con su último mensaje (`null` si el hilo
está vacío, sin omitir filas). Ordenado por recencia, vacíos al final.

→ `200 { success, data: { conversations: [{ peer, lastMessage }] }, error: null }`
→ `401 UNAUTHORIZED`

## 19. `GET /api/users`

Busca usuarios por nombre o email (`?search=<texto>&limit=<1–50>`,
defecto 20). Se excluye al propio usuario.

→ `200 { success, data: { users: [User] }, error: null }` (vacía sin
resultados, nunca 404)
→ `400` (menos de 2 caracteres o `limit` fuera de rango) · `401` · `503`

## 20. `POST /api/groups`

Crea un grupo (`{ name: "1–50 chars", memberIds: [<uuid>, …] }`, al
menos otro invitado además del creador, que queda incluido siempre).
Cada invitado debe existir. El creador es el **administrador**
(`adminId`): el único que puede eliminarlo.

→ `201 { success, data: { id, name, members: [User], adminId, createdAt }, error: null }`
→ `400` (nombre o `memberIds` inválidos, o sin otro miembro) · `401` · `404` (invitado inexistente) · `503`

## 21. `GET /api/groups`

Mis grupos con sus miembros enriquecidos (`User[]`) y su `adminId`.
Vacío → `200 { groups: [] }`.

→ `200 { success, data: { groups }, error: null }` · `401` · `503`

## 22. `POST /api/groups/:groupId/members`

Añade un miembro (`{ userId }`; solo un miembro puede invitar, si no
404 sin revelar si el grupo existe). Idempotente: si ya lo era, 200
igualmente. Los conectados reciben el frame `member_added` (solo si
entraba de verdad).

→ `200 { success, data: { id, name, members, adminId, createdAt }, error: null }`
→ `400` (UUID inválido) · `401` · `404` (no miembro, grupo o destino inexistente) · `503`

## 23. `DELETE /api/groups/:groupId/members/:userId`

Saca a un miembro (cualquiera puede sacar a cualquiera; con tu propio
UUID sales del grupo). Idempotente → 200 aunque no fuera miembro. Al
administrador solo se le saca él mismo (403 si lo intentas siendo otro
miembro) y, si el administrador se va, el grupo se disuelve. Los
conectados reciben el frame `member_removed` (o `group_deleted` si el
grupo se disuelve).

→ `200 { success, data: { removed: true }, error: null }`
→ `400` · `401` · `403` (sacar al administrador sin serlo) · `404` (no miembro o grupo inexistente) · `503`

## 24. `GET /api/groups/:groupId/messages`

Historial del grupo en ascendente, paginado igual que el 1:1
(`?before=<iso>&limit=1–100`, defecto 50 últimos; el corte cae sobre
el final del hilo). Cada mensaje lleva `to` con el UUID del grupo.

→ `200 { success, data: { messages }, error: null }`
→ `400` · `401` · `404` (no miembro o grupo inexistente) · `503`

El tiempo real usa el mismo WS (`§17`): `send` acepta `to` con UUID
de amigo o de grupo, y el `message` entrante de grupo lleva `to` con
el UUID del grupo.

## 25. `DELETE /api/groups/:groupId`

Elimina el grupo (mensajes y membresías en cascada). **Solo el
administrador** (quien lo creó) puede: 403 para el resto de miembros
y 404 si no eres miembro (no se revela si el grupo existe).

→ `200 { success, data: { deleted: true }, error: null }`
→ `400` (UUID inválido) · `401` · `403` (no eres el administrador) · `404` (no miembro o grupo inexistente) · `503`

---

## Notas comunes

- Toda respuesta usa la envoltura `{ success, data, error }`.
- `error.code` es estable (`BAD_REQUEST`, `UNAUTHORIZED`, `INVALID_CREDENTIALS`,
  `FORBIDDEN`, `EMAIL_NOT_CONFIRMED`, `ACCOUNT_DISABLED`, `NOT_FOUND`,
  `CONFLICT`, `PAYLOAD_TOO_LARGE`, `TOO_MANY_REQUESTS`, `INTERNAL_ERROR`,
  `SERVICE_UNAVAILABLE`); `error.message` es para humanos y puede cambiar.
- Todos los mensajes literales y **por qué ocurre cada error**: catálogo
  en [API.md](API.md) §29.
- Ninguna ruta acepta query params ni parámetros de ruta.
- Bodies de más de 100 KB → `413 PAYLOAD_TOO_LARGE`.
- Ruta o método inexistente → `404 NOT_FOUND`.
