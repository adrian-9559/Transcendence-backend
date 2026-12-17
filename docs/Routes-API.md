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
| 11  | `PATCH`  | `/api/auth/profile`           | Bearer | Cambiar nombre visible y/o correo    |
| 12  | `POST`   | `/api/auth/avatar`            | Bearer | Subir o reemplazar la foto de perfil |
| 13  | `DELETE` | `/api/auth/avatar`            | Bearer | Quitar la foto de perfil             |
| 14  | `GET`    | `/api/friends`                | Bearer | Amigos, entrantes y salientes        |
| 15  | `GET`    | `/api/friends/:userId`        | Bearer | Relación con ese usuario             |
| 16  | `POST`   | `/api/friends`                | Bearer | Enviar solicitud de amistad          |
| 17  | `POST`   | `/api/friends/:userId/accept` | Bearer | Aceptar solicitud entrante           |
| 18  | `DELETE` | `/api/friends/:userId`        | Bearer | Rechazar, cancelar o desfacer        |
| 19  | `GET`    | `/api/chat/:userId/messages`  | Bearer | Historial de la conversación         |
| 20  | `WS`     | `/api/chat`                   | Bearer | Chat 1:1 en tiempo real              |
| 21  | `GET`    | `/api/chat/conversations`     | Bearer | Resumen por amigo con último mensaje |
| 22  | `GET`    | `/api/users`                  | Bearer | Buscar usuarios por nombre o email   |
| 23  | `GET`    | `/api/users/:id`              | Bearer | Perfil público de un piloto          |
| 24  | `POST`   | `/api/groups`                 | Bearer | Crear grupo con invitados            |
| 25  | `GET`    | `/api/groups`                 | Bearer | Mis grupos con sus miembros          |
| 26  | `POST`   | `/api/groups/:groupId/members` | Bearer | Añadir un miembro                   |
| 27  | `DELETE` | `/api/groups/:groupId/members/:userId` | Bearer | Sacar a un miembro (o salir) |
| 28  | `GET`    | `/api/groups/:groupId/messages` | Bearer | Historial del grupo                |
| 29  | `DELETE` | `/api/groups/:groupId`   | Bearer | Eliminar el grupo (solo el admin)  |
| 30  | `GET`    | `/api/achievements`           | Bearer | Catálogo de logros con el progreso propio |
| 31  | `POST`   | `/api/matches`                | Bearer | Registrar una partida y sus desbloqueos   |
| 32  | `GET`    | `/api/leaderboard`            | Opcional | Ranking de pilotos con filtros (sin token: público, `me: null`)           |
| 33  | `WS`     | `/api/race`                   | Bearer o invitado | Carrera multijugador: salas, cola y árbitro (frames JSON) |
| 34  | `GET`    | `/api/race/token`             | Bearer | Token corto para el primer frame del WS de carrera        |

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
- `name`: nombre visible, 1–50 caracteres. **Único**: 409 si lo tiene otro piloto.

→ `201 { success, data: { user, session, emailConfirmationRequired }, error: null }`
→ `400 BAD_REQUEST` · `409 CONFLICT` (email o nombre ya registrados) · `429` · `503`

## 5. `POST /api/auth/login`

Autentica con email **o** nombre de usuario + contraseña (exactamente
uno de los dos; aquí **no** se aplica la política de contraseña: una
anterior debe seguir entrando).

```json
{ "email": "ada@example.com", "password": "Secreto-Seguro1" }
// o { "username": "Ada Lovelace", "password": "Secreto-Seguro1" }
```

→ `200 { success, data: { user, session }, error: null }`
→ `400 BAD_REQUEST` (sin identificador, con los dos, o clave extra) · `401 INVALID_CREDENTIALS` (genérico, no revela si el identificador existe) · `403 EMAIL_NOT_CONFIRMED` (email sin confirmar) · `403 ACCOUNT_DISABLED` (cuenta deshabilitada) · `429` · `500` · `503`

## 6. `GET /api/auth/me`

Perfil del portador del token. Cabecera obligatoria:
`Authorization: Bearer <accessToken>`.

→ `200 { success, data: { id, email, name, theme, avatar, level, avatarUrl, createdAt, lastSignInAt }, error: null }`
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
Vale para cualquier proveedor (también una cuenta creada con Google) y,
si el proveedor no puede borrar al primer intento, el backend libera
las filas del piloto y reintenta una vez antes de fallar.
Es **irreversible** e invalida todas las sesiones, así que el cliente
debe descartar sus tokens igual que en el logout. Requiere
`SUPABASE_SERVICE_ROLE_KEY` en el servidor; sin ella responde 500.

## 9. `GET /api/auth/settings`

Ajustes guardados del portador del token. Sin parámetros.

→ `200 { success, data: { theme, avatar: { shape, eyes } }, error: null }`
→ `401 UNAUTHORIZED`

En cuentas anteriores a los ajustes, `theme` y `avatar` son `null`.

## 10. `PATCH /api/auth/settings`

Guarda `theme` y/o `avatar` con `color` (al menos uno, objeto
estricto; el avatar debe venir completo):

```json
{ "theme": "violet", "avatar": { "shape": "Hex flat", "eyes": "Stars", "color": "violet" } }
```

Valores exactos del frontend (`themes.ts`, `eye.ts`): distinguen
mayúsculas. El `color` solo pinta el avatar, no cambia `theme`.
"Reducción de movimiento" no pasa por aquí: vive solo en el
frontend. El `level` nunca se acepta por aquí (400): solo lo sube el
servidor.

→ `200` con los ajustes actualizados
→ `400 BAD_REQUEST` · `401 UNAUTHORIZED` · `429` · `503`

## 11. `PATCH /api/auth/profile`

Cambia el nombre visible y/o el correo del portador del token (al
menos un campo, objeto estricto). El nombre es único entre pilotos
(409 si lo tiene otro, sin distinguir mayúsculas); el email se
normaliza a minúsculas y duplica → 409. Si el proyecto exige confirmar
el cambio de email, la respuesta trae `emailConfirmationRequired:
true` y el `user` conserva el anterior.

→ `200 { success, data: { user, emailConfirmationRequired }, error: null }`
→ `400` (body vacío, nombre vacío o de más de 50, email malformado, clave extra) · `401` · `409` · `503`

## 12. `POST /api/auth/avatar`

Sube (o reemplaza) la foto del portador del token. `multipart/form-data`
con el campo `file`: JPEG, PNG o WebP de 2 MB como máximo. El backend
la guarda en el bucket `avatars` y borra la anterior.

→ `200 { success, data: { avatarUrl }, error: null }`
→ `400` (sin fichero o MIME no permitido) · `401` · `413` (más de 2 MB) · `500` · `503`

## 13. `DELETE /api/auth/avatar`

Quita la foto del portador del token y borra el objeto. Idempotente:
sin foto se responde éxito igual.

→ `200 { success, data: { avatarUrl: null }, error: null }`
→ `401` · `500` · `503`

## 14. `GET /api/friends`

Amigos aceptados más solicitudes entrantes y salientes, con perfiles
completos. Sin query params.

→ `200 { success, data: { friends, incoming, outgoing }, error: null }`
→ `401 UNAUTHORIZED`

## 15. `GET /api/friends/:userId`

La relación con ese usuario, si existe.

→ `200 { success, data: { friendship: { status, createdAt }, friend }, error: null }`
→ `400 BAD_REQUEST` (UUID inválido) · `401` · `404 NOT_FOUND` (sin relación)

## 16. `POST /api/friends`

Envía una solicitud (`{ "friendId": "<uuid>" }`, objeto estricto).

→ `201` al crearla · `200` si ya había una entrante y se acepta
→ `400` (UUID inválido, clave extra, a uno mismo) · `401` · `404` (destino inexistente) · `409` (ya amigos o ya enviada)

## 17. `POST /api/friends/:userId/accept`

Acepta la solicitud entrante de ese usuario.

→ `200 { success, data: { friendship: { status: "accepted", … }, friend }, error: null }`
→ `400` · `401` · `404` (sin pendiente entrante: no revela nada)

## 18. `DELETE /api/friends/:userId`

Rechaza, cancela o deshace la amistad. Idempotente: sin fila, éxito.

→ `200 { success, data: { removed: true }, error: null }`
→ `400` · `401`; nunca 404

## 19. `GET /api/chat/:userId/messages`

Historial con ese usuario en ascendente, paginado por cursor
(`?before=<iso>&limit=1–100`, defecto 50 últimos). Solo entre amigos
aceptados.

→ `200 { success, data: { messages: [{ id, from, to, body, at }] }, error: null }`
→ `400` (UUID o query inválidos) · `401` · `404` (sin amistad aceptada)

## 20. WebSocket `/api/chat`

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

## 21. `GET /api/chat/conversations`

Resumen por amigo aceptado con su último mensaje (`null` si el hilo
está vacío, sin omitir filas). Ordenado por recencia, vacíos al final.

→ `200 { success, data: { conversations: [{ peer, lastMessage }] }, error: null }`
→ `401 UNAUTHORIZED`

## 22. `GET /api/users`

Busca usuarios por nombre o email (`?search=<texto>&limit=<1–50>`,
defecto 20). Se excluye al propio usuario.

→ `200 { success, data: { users: [User] }, error: null }` (vacía sin
resultados, nunca 404)
→ `400` (menos de 2 caracteres o `limit` fuera de rango) · `401` · `503`

## 23. `GET /api/users/:id`

Perfil público de un piloto: sin correo ni fechas de sesión (`id`,
`name`, `theme`, `avatar` con `color`, `level`, `avatarUrl`,
`createdAt`). Sin fila en `profiles`, valores por defecto.

→ `200 { success, data: { … }, error: null }`
→ `400` (UUID inválido) · `401` · `404` (el piloto no existe)

## 24. `POST /api/groups`

Crea un grupo (`{ name: "1–50 chars", memberIds: [<uuid>, …] }`, al
menos otro invitado además del creador, que queda incluido siempre).
Cada invitado debe existir. El creador es el **administrador**
(`adminId`): el único que puede eliminarlo.

→ `201 { success, data: { id, name, members: [User], adminId, createdAt }, error: null }`
→ `400` (nombre o `memberIds` inválidos, o sin otro miembro) · `401` · `404` (invitado inexistente) · `503`

## 25. `GET /api/groups`

Mis grupos con sus miembros enriquecidos (`User[]`) y su `adminId`.
Vacío → `200 { groups: [] }`.

→ `200 { success, data: { groups }, error: null }` · `401` · `503`

## 26. `POST /api/groups/:groupId/members`

Añade un miembro (`{ userId }`; solo un miembro puede invitar, si no
404 sin revelar si el grupo existe). Idempotente: si ya lo era, 200
igualmente. Los conectados reciben el frame `member_added` (solo si
entraba de verdad).

→ `200 { success, data: { id, name, members, adminId, createdAt }, error: null }`
→ `400` (UUID inválido) · `401` · `404` (no miembro, grupo o destino inexistente) · `503`

## 27. `DELETE /api/groups/:groupId/members/:userId`

Saca a un miembro (cualquiera puede sacar a cualquiera; con tu propio
UUID sales del grupo). Idempotente → 200 aunque no fuera miembro. Al
administrador solo se le saca él mismo (403 si lo intentas siendo otro
miembro) y, si el administrador se va, el grupo se disuelve. Los
conectados reciben el frame `member_removed` (o `group_deleted` si el
grupo se disuelve).

→ `200 { success, data: { removed: true }, error: null }`
→ `400` · `401` · `403` (sacar al administrador sin serlo) · `404` (no miembro o grupo inexistente) · `503`

## 28. `GET /api/groups/:groupId/messages`

Historial del grupo en ascendente, paginado igual que el 1:1
(`?before=<iso>&limit=1–100`, defecto 50 últimos; el corte cae sobre
el final del hilo). Cada mensaje lleva `to` con el UUID del grupo.

→ `200 { success, data: { messages }, error: null }`
→ `400` · `401` · `404` (no miembro o grupo inexistente) · `503`

El tiempo real usa el mismo WS (`§17`): `send` acepta `to` con UUID
de amigo o de grupo, y el `message` entrante de grupo lleva `to` con
el UUID del grupo.

## 29. `DELETE /api/groups/:groupId`

Elimina el grupo (mensajes y membresías en cascada). **Solo el
administrador** (quien lo creó) puede: 403 para el resto de miembros
y 404 si no eres miembro (no se revela si el grupo existe).

→ `200 { success, data: { deleted: true }, error: null }`
→ `400` (UUID inválido) · `401` · `403` (no eres el administrador) · `404` (no miembro o grupo inexistente) · `503`

## 30. `GET /api/achievements`

Catálogo de logros con el progreso del piloto encima. Lleva el
catálogo **entero** aunque no haya progreso (`value: 0` donde no hay
fila; `updatedAt` solo viaja con fila). Sin logros activos responde
200 con `achievements: []`.

→ `200 { success, data: { achievements: [{ code, title, description, tiers, unit, scope, mode, metric, value, updatedAt? }] }, error: null }`
→ `401`

## 31. `POST /api/matches`

Registra la partida del portador del token, actualiza el progreso
(suma globales, mejor marca en `match`, recalcula el `level` desde el
`totalScore`) y responde con lo desbloqueado en esta llamada.
`mode` (`landing` | `race`) obligatorio; el resto de campos ausentes
cuentan como 0 salvo `timeMs` (obligatorio, no desbloquea). El cuerpo
acepta además `fuel` (number ≥ 0, defecto 0): no desbloquea nada, se
guarda para poder rankear por él.

→ `201 { success, data: { match: { id, recordedAt }, unlocked: [{ code, tier }] }, error: null }`
→ `400` (`mode` desconocido o cuerpo ilegible) · `401` · `503`

Guía completa con ejemplos: [LEADERBOARD.md](LEADERBOARD.md) §2.

## 32. `GET /api/leaderboard`

Ranking de pilotos calculado en vivo sobre las partidas registradas.
Query opcional y combinable: `metric` (11 métricas, defecto `score`),
`mode` (`all` | `landing` | `race`), `period` (`all` | `day` | `week` |
`month`, ventanas rodantes), `from`/`to` (ISO, `to` exclusivo;
excluyentes con `period`), `scope` (`all` | `friends`, con los amigos
aceptados y tú), `limit` (1–100, defecto 50) y `offset` (defecto 0).

Los empates comparten posición (1, 1, 3) y `me` trae tu posición en el
ranking completo aunque no salgas en la página.

→ `200 { success, data: { entries: [{ rank, pilot, value, matchesPlayed }], total, limit, offset, filters, me }, error: null }`
→ `400` (query inválida o filtros mal combinados) · `401` · `503`

Contrato completo en [API.md](API.md) §38 y guía en
[LEADERBOARD.md](LEADERBOARD.md) §3.

---

## 33. WebSocket `/api/race`

Carrera de 2 pilotos sobre el mismo terreno (semilla del servidor).
Primer frame: `{type:"auth",token}` (cuenta) o
`{type:"auth",guest:{id,name}}` (invitado efímero, prefijo `guest:`).
Después: `create`/`join{code}`/`queue`, `progress` (relay 250 ms),
`landed`/`crash`. El servidor responde `created`/`joined`/`queued`/
`start{seed,you,opponent}`/`rival`/`ended{result,reason,unlocked}`/
`error`/`pong`. Cierre de auth: `4401`.

Contrato completo y reglas del árbitro:
[API.md](API.md) §41 y guía [RACE.md](RACE.md).

---

## 34. `GET /api/race/token`

Valida el Bearer y lo devuelve para el primer frame del WebSocket
(`{token}`); sin token o inválido → `401`. La web usa su puente de
Next en el mismo origen (la cookie no viaja cross-site en
producción); esta ruta es el contrato directo del backend.

---

## Notas comunes

- Toda respuesta usa la envoltura `{ success, data, error }`.
- `error.code` es estable (`BAD_REQUEST`, `UNAUTHORIZED`, `INVALID_CREDENTIALS`,
  `FORBIDDEN`, `EMAIL_NOT_CONFIRMED`, `ACCOUNT_DISABLED`, `NOT_FOUND`,
  `CONFLICT`, `PAYLOAD_TOO_LARGE`, `TOO_MANY_REQUESTS`, `INTERNAL_ERROR`,
  `SERVICE_UNAVAILABLE`); `error.message` es para humanos y puede cambiar.
- Todos los mensajes literales y **por qué ocurre cada error**: catálogo
  en [API.md](API.md) §35.
- Los datos entran por `body` (JSON), query (`search`, `before&limit`)
  o parámetros de ruta (`:id`, `:groupId`, …); el avatar además acepta
  `multipart/form-data`.
- Bodies JSON de más de 100 KB → `413 PAYLOAD_TOO_LARGE` (la foto del
  avatar tiene su propio tope de 2 MB).
- Ruta o método inexistente → `404 NOT_FOUND`.
