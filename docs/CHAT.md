# CHAT — cómo funciona y cómo integrarlo desde el frontend

Chat 1:1 en tiempo real entre amigos, con historial persistido. Esta
guía explica la arquitectura del backend y trae ejemplos listos para
copiar en el frontend (sin tocar su código: solo hay que seguir el
protocolo de aquí).

URLs:

| Entorno    | HTTP                                              | WebSocket                                                |
| ---------- | ------------------------------------------------- | -------------------------------------------------------- |
| Local      | `http://localhost:3000`                           | `ws://localhost:3000/api/chat`                           |
| Producción | `https://transcendence-backend-6pzf.onrender.com` | `wss://transcendence-backend-6pzf.onrender.com/api/chat` |

Referencia rápida de rutas en [API.md](API.md) (§18 historial, §19
protocolo) y tabla `messages` en [SUPABASE.md](SUPABASE.md) (§6).

---

## 1. Cómo funciona por dentro

El chat vive en el **mismo proceso y puerto** que la API HTTP: la
librería `ws` atiende el upgrade solo en la ruta `/api/chat`
(`src/chat/chat.gateway.ts`, enganchado en `src/main.ts`). No hay
servidor ni puerto aparte.

```
navegador ──HTTP upgrade /api/chat──▶ Express + ws (mismo :3000)
                                              │
                        ┌─────────────────────┼─────────────────────┐
                        ▼                     ▼                     ▼
                  validar token     comprobar amigo o grupo    guardar + entregar
                  (Supabase Auth)   (friendships/group_members) (tabla messages)
```

**Ciclo de una conexión:**

1. El cliente conecta anónimo. Empieza un temporizador de **5 s**.
2. El **primer frame debe ser el `auth`** con el Bearer. El token no
   viaja en la URL a propósito: acabaría en los logs de acceso.
3. Token válido → se registra el socket y se cancela el temporizador.
   Token inválido o silencio → error + cierre `4401`.
4. Cada frame `send` se valida (zod), se comprueba amistad
   **aceptada** o membresía del grupo, se persiste y se entrega a los
   sockets del destinatario (o de cada miembro conectado salvo el
   emisor, en grupo); el emisor siempre recibe confirmación.
5. Al cerrar (o caer) un socket se elimina del registro. En apagado
   (`SIGTERM`/`SIGINT`) se cierran los sockets con código `1001`
   antes de parar el HTTP.

**Dónde vive cada cosa:**

| Pieza                              | Fichero                                       |
| ---------------------------------- | --------------------------------------------- |
| Protocolo (frames y esquemas)      | `src/models/chat.model.ts`                    |
| Conexiones y dispatch (1:1+grupos) | `src/chat/chat.gateway.ts`                    |
| Persistencia e historial 1:1       | `src/chat/chat.repository.ts`                 |
| Avisos de grupo borrado (bus)      | `src/chat/chat.events.ts`                     |
| Regla "solo amigos" (historial)    | `src/chat/chat.service.ts`                    |
| Ruta `GET /:userId/messages`       | `src/chat/chat.routes.ts`                     |
| Grupos (rutas+regla "solo miembro")| `src/groups/groups.routes.ts`, `src/groups/groups.service.ts` |
| Tablas + RLS                       | `src/database/schema.ts` (`messages`, `groups`, `group_members`) |

**Decisiones que condicionan al frontend:**

- **Sin conexión no hay envío**: si el destinatario está offline, el
  mensaje queda guardado y se lee con el historial. No hay push.
- **Una sola instancia** (plan gratuito de Render): las conexiones
  viven en memoria (`ConnectionRegistry`). Si algún día hay varias
  instancias, el único punto a cambiar es ese registro (por Redis
  pub/sub); el protocolo no cambia.
- **Heartbeat cada 30 s** (ping/pong): Render corta conexiones ociosas,
  así que el frontend debe reconectar ante cualquier cierre (ver §4).
- **Mensajes inmutables**: sin `UPDATE` ni `DELETE` en RLS. No hay
  editar, borrar, "escribiendo…" ni acuses de lectura: fuera de
  alcance a propósito.

---

## 2. Conectar y autenticar

```ts
const WS_URL = 'wss://transcendence-backend-6pzf.onrender.com/api/chat';
// En local: 'ws://localhost:3000/api/chat'
// El accessToken sale del login o del registro ([AUTH.md](AUTH.md) §§2–3).

const ws = new WebSocket(WS_URL);

ws.onopen = () => {
	// PRIMERO y sin falta: el auth. Sin él en 5 s, cierre 4401.
	ws.send(JSON.stringify({ type: 'auth', token: accessToken }));
};
```

- No pongas el token en la URL (`?token=…`): lo rechaza el diseño y
  además quedaría en logs.
- Tras el `auth` llega la presencia: `{ type: "presence", online: [...] }`
  con los userId que tienen el chat abierto (incluido el tuyo). Sin esa
  lista, los cambios que lleguen después no se pueden aplicar.
  Si algo falla, llega `{ type: "error", code: "UNAUTHORIZED" }` y se
  cierra con `4401` (token caducado → pide login de nuevo, §5).
- Cambios de presencia: `{ type: "presence_changed", userId, online }`
  cuando un piloto abre (su primer socket) o cierra (su último socket)
  el chat. Abrir una segunda pestaña no avisa; cerrarla tampoco.

---

## 3. Enviar y recibir

```ts
// Enviar (a un amigo aceptado o a un grupo donde se es miembro; body de 1 a 1000)
ws.send(JSON.stringify({ type: 'send', to: friendOrGroupId, body: 'hola' }));

ws.onmessage = (event) => {
	const frame = JSON.parse(event.data);

	if (frame.type === 'sent') {
		// { to, id, at } — guardado y (si estaba online) entregado.
		// En grupo, `to` es el UUID del grupo.
		markAsDelivered(frame.to, frame.id);
	}
	if (frame.type === 'message') {
		// { id, from, to, body, at } — entrante de un amigo.
		// En grupo, `to` es el UUID del grupo.
		paintMessage(frame);
	}
	if (frame.type === 'group_deleted') {
		// { groupId, name } — el grupo ya no existe: lo borró su
		// administrador (o se disolvió al salir él). Ciérralo en la UI.
		closeGroup(frame.groupId);
	}
	if (frame.type === 'member_added') {
		// { groupId, name, userId, addedBy } — alguien ha entrado. Si
		// userId es tu id, te han invitado: abre el grupo.
		if (frame.userId === myId) openGroup(frame.groupId);
		else refreshMembers(frame.groupId);
	}
	if (frame.type === 'member_removed') {
		// { groupId, name, userId, removedBy } — alguien ha salido o ha
		// sido expulsado. Si userId es tu id, te han sacó (o te has
		// salido): cierra el grupo.
		if (frame.userId === myId) closeGroup(frame.groupId);
		else refreshMembers(frame.groupId);
	}
	if (frame.type === 'presence') {
		// { online: string[] } — lista entera al autenticar. Es la base:
		// sin ella, los presence_changed se descartan.
		setOnline(frame.online);
	}
	if (frame.type === 'presence_changed') {
		// { userId, online } — alguien ha abierto o cerrado el chat.
		applyPresenceChanged(frame.userId, frame.online);
	}
	if (frame.type === 'error') {
		handleChatError(frame.code); // ver tabla de abajo
	}
};
```

**Frames que envía el servidor:**

| `type`             | Cuándo llega                                              | Campos                |
| ------------------ | --------------------------------------------------------- | --------------------- |
| `message`          | Llega un mensaje (1:1 o de grupo)                         | `id, from, to, body, at` |
| `sent`             | Tu mensaje se guardó                                      | `to, id, at`          |
| `presence`         | Lista entera al autenticar                                | `online: string[]`    |
| `presence_changed` | Un piloto abre o cierra su último socket                  | `userId, online`      |
| `group_deleted`    | El grupo fue eliminado (o se disolvió)                    | `groupId, name`       |
| `member_added`     | Un miembro ha entrado en el grupo                         | `groupId, name, userId, addedBy` |
| `member_removed`   | Un miembro ha salido o ha sido expulsado                  | `groupId, name, userId, removedBy` |
| `error`            | Fallo del envío o del `auth`                              | `code`                |

Los frames de grupo solo los reciben los sockets de los miembros del
grupo:

- `group_deleted` llega a todos sus miembros (incluido el
  administrador que lo borró).
- `member_added` llega a los que ya estaban **y al que entra**: así
  este último abre la conversación sin recargar.
- `member_removed` llega a los que quedan **y al que se va**: así sabe
  al instante que ya no forma parte del grupo (si `userId` es su propio
  id, es él).

Los miembros que estén offline no se enteran: al recargar, el grupo ya
no aparece en `GET /api/groups` (si se les expulsó) o su lista de
miembros está actualizada.

**Errores (`{ type: "error", code }`): la conexión sigue abierta**
(solo el `auth` fallido la cierra). A diferencia de la API HTTP, el
frame de error **no lleva `message`**: solo el código, y el por qué de
cada uno:

| `code`           | Cuándo llega                                          | Por qué ocurre                                                  | Qué hacer en la UI                                             |
| ---------------- | ----------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------- |
| `BAD_FRAME`      | JSON roto o forma inválida                            | El frame no se pudo interpretar (o no es el que toca en este momento) | Bug del cliente: no reintentar, loguear                        |
| `UNAUTHORIZED`   | Token malo (fuera del `auth` inicial)                 | El token del `auth` no vale: caducado, revocado o falso         | Borrar sesión e ir al login (además se cierra con `4401`)      |
| `NOT_FRIENDS`    | Sin amistad aceptada con `to` (ni membresía de grupo) | No hay relación que permita escribir a ese destino              | No ofrecer el chat con ese destino; nada se guardó             |
| `INTERNAL_ERROR` | Fallo al guardar                                      | La BD o el proveedor fallaron al persistir o entregar el mensaje | Reintentar el envío más tarde                                  |

Los errores de la API HTTP (historial, grupos, etc.) van por su cuenta
con el sobre `{ success, data, error }`: ver [API.md](API.md) §29
(catálogo de errores).

---

## 4. Reconexión con backoff (obligatoria)

El socket se puede cerrar en cualquier momento: caída de red,
reinicio del servidor o el plan gratuito de Render, que **apaga el
servicio a los 15 min sin tráfico** (al despertar tarda ~1 min).
Sin reconexión, el chat "muere" en silencio.

```ts
let retries = 0;
let ws: WebSocket | null = null;

function connectChat() {
	ws = new WebSocket(WS_URL);

	ws.onopen = () => {
		retries = 0; // éxito: se resetea la espera
		ws!.send(JSON.stringify({ type: 'auth', token: accessToken }));
	};

	ws.onmessage = (event) => onChatFrame(JSON.parse(event.data));

	ws.onclose = () => {
		// Espera creciente 1s → 2s → 4s … con tope de 30 s.
		const wait = Math.min(1000 * 2 ** retries, 30_000);
		retries += 1;
		setTimeout(connectChat, wait);
	};
}
```

Notas:

- Al reconectar **no se pierde nada**: lo enviado mientras tanto
  sigue en la tabla y se recupera con el historial (§5).
- Un `401`/`4401` por token caducado **no** debe reconectar en bucle:
  distingue el cierre por auth (pide login) del resto (reconecta).
- Evita dos sockets vivos a la vez del mismo usuario: cierra el
  anterior antes de abrir el nuevo al cambiar de pantalla.

---

## 5. Historial y paginación

`GET /api/chat/:userId/messages` devuelve la conversación en
**ascendente** (lista para pintar). Solo entre amigos aceptados; si
no, 404 sin revelar nada.

```ts
// Últimos 50 (defecto)
const res = await fetch(`${API}/api/chat/${friendId}/messages`, {
	headers: { Authorization: `Bearer ${accessToken}` },
});
const { messages } = (await res.json()).data;
// messages: [{ id, from, to, body, at }]

// Anteriores: cursor con el `at` del más antiguo en pantalla
const older = await fetch(
	`${API}/api/chat/${friendId}/messages?before=${oldestAt}&limit=20`,
	{ headers: { Authorization: `Bearer ${accessToken}` } },
);
```

- `before` es exclusivo (ISO 8601) y `limit` va de 1 a 100.
- **Deduplica por `id`** al mezclar historial con mensajes en vivo:
  un mensaje enviado justo al recargar puede venir por las dos vías.
- Ordena por `at`; el `id` (UUID aleatorio) no ordena.
- Por dentro se lee siempre en descendente (así `limit` corta por el
  final, donde están los últimos) y se invierte al responder; el
  contrato ascendente no cambia.
- Para la lista de chats no hace falta un historial por amigo:
  `GET /api/chat/conversations` devuelve cada amigo con su último
  mensaje en una sola llamada (ver [API.md](API.md) §20).
- El historial de un grupo se lee con
  `GET /api/groups/:groupId/messages` (mismo `?before&limit`, mismo
  ascendente; cada mensaje lleva `to` con el UUID del grupo).

---

## 6. Límites y notas de producción

- **Plan gratuito de Render**: apaga a los 15 min sin tráfico y la
  primera petición/socket tarda ~1 min. Prevé estado de carga y
  reconexión (§4). Para juego + chat en tiempo real hará falta plan
  de pago (límites completos en [DEPLOY.md](DEPLOY.md) §4).
- **750 h/mes** por workspace; sin shell SSH; 512 MB de RAM.
- Los mensajes viven en Postgres (no en memoria): sobreviven a
  reinicios y despliegues. Al borrar una cuenta, sus mensajes caen en
  cascada (`ON DELETE CASCADE`).
- Todo el tráfico va por `wss://` en producción (TLS terminado por
  Render); el cliente usa siempre la URL `wss://`, nunca `ws://`.
