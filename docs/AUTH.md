# Auth — guía de integración para el frontend

Cómo registrar usuarios, iniciar sesión y llamar a la API autenticada.
Si buscas la referencia ruta por ruta, está en [API.md](API.md); la
guía de configuración del perfil (nombre, correo, tema, avatar, foto
y nivel), en [PERFIL.md](PERFIL.md); esto es
el manual de uso desde el cliente.

URLs base:

| Entorno    | Base                                              |
| ---------- | ------------------------------------------------- |
| Local      | `http://localhost:3000`                           |
| Producción | `https://transcendence-backend-6pzf.onrender.com` |

> En producción (plan gratuito) el servicio se apaga a los 15 min sin
> tráfico y tarda ~1 min en despertar. Prevé un estado de carga en el
> primer arranque.

---

## 1. Cómo funciona

La API no guarda sesiones en servidor: es _stateless_. Tras el registro
o el login recibes dos tokens (JWT de Supabase) y a partir de ahí el
navegador los presenta en cada petición. El backend valida cada token
contra Supabase, así que un token caducado o revocado deja de funcionar
aunque su firma siga siendo válida.

```
registro / login  →  { user, session }  →  guardas los tokens
toda petición privada  →  Authorization: Bearer <accessToken>
logout  →  el servidor revoca la sesión + tú borras los tokens
```

Índice rápido de todas las rutas en una página:
[Routes-API.md](Routes-API.md).

---

## 1b. ¿Hay cuenta? — `POST /api/auth/lookup`

Para el login por pasos: primero se escribe el correo (o el nombre) y
según haya cuenta o no se pide la contraseña o se abre el alta.

```ts
const res = await fetch(`${API}/api/auth/lookup`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({ identifier: 'ada@example.com' }),
});
// 200 → { success: true, data: { exists: true } }
```

- Con `@` busca por correo; sin `@`, por nombre de usuario. Sin
  distinguir mayúsculas.
- **Dice qué correos tienen cuenta** (lo mismo que ya dice el registro
  con su 409). Por eso tiene límite: 60 consultas por minuto en total;
  la 61 da **429**. 503 si Supabase no responde.
- Va por `POST` y no por `GET` para que el correo no quede en la URL
  (ni en los logs de acceso).

## 2. Registro — `POST /api/auth/register`

**Enviar** (JSON, los tres campos obligatorios):

| Campo      | Reglas                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------ |
| `email`    | Formato de email válido. Se normaliza solo (espacios y mayúsculas), no hace falta sanearlo |
| `password` | 6–200 caracteres, con al menos **una minúscula, una mayúscula y un número**                |
| `name`     | Nombre visible, 1–50 caracteres                                                            |

```ts
const res = await fetch(`${API}/api/auth/register`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({ email, password, name }),
});
const body = await res.json();
```

**Recibir** (201):

```json
{
	"success": true,
	"data": {
		"user": {
			"id": "33b8726c-…",
			"email": "ada@example.com",
			"name": "Ada Lovelace",
			"theme": null,
			"avatar": null,
			"level": 1,
			"avatarUrl": null,
			"createdAt": "2026-10-06T14:42:00.456Z",
			"lastSignInAt": "2026-10-06T14:42:00.478Z"
		},
		"session": {
			"accessToken": "eyJhbGciOi…",
			"refreshToken": "v1-abc123…",
			"tokenType": "bearer",
			"expiresIn": 3600,
			"expiresAt": 1791301320
		},
		"emailConfirmationRequired": false
	},
	"error": null
}
```

Guarda `user` (perfil) y `session` (tokens). `emailConfirmationRequired`
hoy es siempre `false`;
si algún día se activa la confirmación por email, `session` vendrá a
`null` y habrá que mostrar "revisa tu correo" en vez de dar la sesión
por hecha.

**Si falla:**

| Status | `error.code`         | `error.message`                              | Qué significa                                              | Qué hacer en la UI                                |
| ------ | -------------------- | -------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------- |
| 400    | `BAD_REQUEST`        | `Invalid request data` (+ `details` por campo) | El body no valida: falta un campo, el email no tiene formato, la contraseña no cumple la política | Pintar el error junto a cada campo del formulario |
| 400    | `BAD_REQUEST`        | El del proveedor (p. ej. `Password should be at least 6 characters`) | La contraseña no cumple la política de Supabase | Pintarlo tal cual: ya dice qué falta |
| 409    | `CONFLICT`           | `This email is already registered`            | Ya hay una cuenta con ese email                            | Ofrecer "¿ya tienes cuenta? Inicia sesión"        |
| 409    | `CONFLICT`           | `This name is already taken`                  | El nombre lo tiene otro piloto (da igual mayúsculas)      | Pedir otro nombre                                 |
| 429    | `TOO_MANY_REQUESTS`  | `Too many attempts. Try again later`           | Rate limit de Supabase                                     | Pedir que espere y reintente                      |
| 503    | `SERVICE_UNAVAILABLE`| `The authentication service is unavailable`    | Supabase caído                                              | Aviso genérico + reintentar más tarde             |

El 409 **sí** dice que el email existe (no hay otra forma de guiar al
usuario al login). Es el comportamiento estándar. El del nombre
también dice la causa para que el formulario pida otro.

---

## 3. Login — `POST /api/auth/login`

**Enviar:** email **o** nombre de usuario (exactamente uno), más la
contraseña:

| Campo      | Reglas                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| `email`    | Email válido (se normaliza). Obligatorio si no hay `username`                                                 |
| `username` | Nombre visible, 1–50 caracteres. Obligatorio si no hay `email`                                               |
| `password` | La que puso al registrarse. **Aquí no se aplica la política** (una contraseña anterior debe seguir entrando) |

```ts
const res = await fetch(`${API}/api/auth/login`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({ email, password }),
	// o body: JSON.stringify({ username, password }),
});
```

**Recibir** (200): `{ user, session }` con la misma forma que en el
registro (sin `emailConfirmationRequired`). Sin ninguno de los dos
identificadores, o con los dos a la vez: 400.

**Si falla:**

Cada causa tiene su propio `code` en `error.code`. **Decide el mensaje
por el código, no por el texto**: el texto puede cambiar, el código no.
Todos los textos salen en inglés; si la UI los traduce, tradúcelos en
el frontend.

| Status | `error.code`         | Qué significa                | Qué hacer en la UI                                                                                                            |
| ------ | -------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 400    | `BAD_REQUEST`        | Body mal formado             | Error de formulario; `error.details` trae el detalle por campo (`{ field, message }`)                                            |
| 401    | `INVALID_CREDENTIALS`| Identificador o contraseña no cuadran | "Email o contraseña incorrectos". **Nunca distingas** si el email existe: es el mismo código y el mismo mensaje en ambos casos a propósito |
| 403    | `EMAIL_NOT_CONFIRMED`| La cuenta existe, falta confirmar el email | "Confirma tu email y vuelve a entrar" (ofrece reenviar la confirmación si lo hay)                                |
| 403    | `ACCOUNT_DISABLED`   | La cuenta está deshabilitada | "Esta cuenta está deshabilitada" (no reintentes: no va a pasar)                                                                 |
| 429    | `TOO_MANY_REQUESTS`  | Rate limit                   | "Demasiados intentos, espera un momento"                                                                                        |
| 500    | `INTERNAL_ERROR`     | Fallo del servidor            | "Algo ha ido mal, inténtalo más tarde"                                                                                          |
| 503    | `SERVICE_UNAVAILABLE` | Supabase Auth caído          | "El servicio no está disponible, inténtalo más tarde"                                                                          |

```ts
// El sobre de error: el código es lo que decide el mensaje.
const body = await res.json();
if (!body.success) {
  switch (body.error.code) {
    case 'INVALID_CREDENTIALS':
      return 'Email, nombre o contraseña incorrectos';
    case 'EMAIL_NOT_CONFIRMED':
      return 'Confirma tu email para entrar';
    case 'ACCOUNT_DISABLED':
      return 'Esta cuenta está deshabilitada';
    case 'TOO_MANY_REQUESTS':
      return 'Demasiados intentos, espera un momento';
    default:
      return 'No hemos podido iniciar sesión, inténtalo más tarde';
  }
}
```

---

## 3b. Entrar con Google — `POST /api/auth/google`

> Guía completa y dedicada (activación en Google Cloud y Supabase,
> contrato, integración GIS y redirect, seguridad, tests, checklist):
> [GOOGLE_AUTH.md](GOOGLE_AUTH.md).

Requiere el proveedor Google activado en Supabase (Dashboard →
Authentication → Providers → Google). El frontend obtiene el `idToken`
con Google Identity Services (botón "Sign in with Google") y lo envía
aquí; el backend lo canjea con `signInWithIdToken` y responde 200 con
`{ user, session }`, igual que el login (sin
`emailConfirmationRequired`: Google ya verificó el email).

```ts
const res = await fetch(`${API}/api/auth/google`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({ idToken }), // opcional: { idToken, name }
});
const { user, session } = (await res.json()).data;
```

- `name` solo se usa en la primera entrada (cuando aún no hay fila en
  `profiles`); después se ignora (el nombre lo manda
  `PATCH /api/auth/profile`). Si se omite, se usa el nombre que traiga
  Google (`full_name` / `name`) o el prefijo del email.
- Si el nombre de Google lo tiene otro piloto, **no** hay 409: se deriva
  uno libre (`<nombre> <4 del id>`) para no dejar la cuenta sin perfil.
- Alternativa sin GIS: `GET /api/auth/google/url?redirectTo=<url>`
  devuelve `{ url }` (consentimiento de Google); el frontend redirige
  allí y Supabase devuelve al `redirectTo` con la sesión.

**Si falla:**

| Status | Qué significa | Qué hacer en la UI |
| ------ | ------------- | ------------------- |
| 400 | Body sin `idToken` | Error de integración (no del usuario) |
| 401 | `idToken` caducado o falso | "No hemos podido entrar con Google, inténtalo de nuevo" |
| 503 | Proveedor no activado en Supabase o Supabase caído | Aviso genérico + reintentar |

---

## 3c. Recuperar la contraseña

> Guía completa y dedicada (activación en Supabase, contrato,
> callback del frontend, seguridad, tests, checklist):
> [PASSWORD_RECOVERY.md](PASSWORD_RECOVERY.md).

Dos pasos: pedir el email y fijar la nueva con el token del enlace.

```ts
// 1. Pedir el email (siempre 200, exista o no la cuenta: no enumera)
await fetch(`${API}/api/auth/password/recover`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({ email, redirectTo: 'https://tu-frontend.example.com/reset-password' }),
});
// 2. En /reset-password, el enlace trae #access_token=…&type=recovery:
//    se lee el access_token y se fija la nueva (misma política que el registro)
await fetch(`${API}/api/auth/password/reset`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({ token, newPassword }),
});
// 200 { reset: true } + caen las demás sesiones → ir al login
```

- El recover responde siempre `{ sent: true }`: el mensaje de la UI
  debe ser genérico ("si ese correo está registrado, te hemos
  enviado el enlace").
- `redirectTo` es opcional: en producción el backend fija el origen
  al de la web (`FRONTEND_URL`) y solo conserva el path, así que el
  frontend puede mandar `localhost` sin miedo; en desarrollo se
  respeta lo que pida. Detalle en
  [PASSWORD_RECOVERY.md](PASSWORD_RECOVERY.md) §3.1.1.
- El reset no pide la contraseña anterior (el token demuestra la
  propiedad del correo) y revoca las demás sesiones.
- 401 en el reset = enlace caducado o inválido: ofrece pedir otro.

---

## 4. Peticiones autenticadas

Todas las rutas privadas piden la cabecera:

```
Authorization: Bearer <accessToken>
```

Sin cabecera → 401 `Missing Authorization header`. Con otro esquema
(`Basic`, token vacío…) → 401. Con token caducado, falso o revocado →
401 `Invalid or expired token`.

```ts
async function api(path: string, accessToken: string, init: RequestInit = {}) {
	const res = await fetch(`${API}${path}`, {
		...init,
		headers: { ...init.headers, Authorization: `Bearer ${accessToken}` },
	});
	const body = await res.json();
	if (!body.success && body.error.code === 'UNAUTHORIZED') {
		forgetSession(); // tokens muertos: fuera y a la pantalla de login
	}
	return body;
}
```

Regla de oro: ante un 401 en una ruta privada, borra la sesión guardada
y manda al login. No reintentes con el mismo token.

---

## 5. Validar la sesión al arrancar — `GET /api/auth/me`

Al abrir la app, si hay tokens guardados, comprueba que siguen vivos
antes de dar la sesión por buena:

```ts
const res = await fetch(`${API}/api/auth/me`, {
	headers: { Authorization: `Bearer ${accessToken}` },
});
```

- **200** → devuelve el `user` completo (id, email, `name`, `theme`,
  `avatar` con `color`, `level`, `avatarUrl`, fechas). Sesión válida.
- **401** → token muerto. Borra lo guardado y pide login.

---

## 6. Cerrar sesión — `POST /api/auth/logout`

Revoca la sesión en el servidor. El body es opcional:

| Body                    | Efecto                                             |
| ----------------------- | -------------------------------------------------- |
| _(vacío)_               | Cierra solo esta sesión (`local`)                  |
| `{ "scope": "global" }` | Cierra además todas las demás sesiones del usuario |

```ts
await fetch(`${API}/api/auth/logout`, {
	method: 'POST',
	headers: {
		Authorization: `Bearer ${accessToken}`,
		'Content-Type': 'application/json',
	},
	body: JSON.stringify({}), // o { scope: 'global' }
});
// Y SIEMPRE, hagas lo que hagas el servidor:
forgetSession();
```

⚠️ **El paso del cliente es obligatorio**: el servidor revoca la sesión,
pero el JWT que guardaste sigue siendo válido por firma hasta que
caduca. Si no lo borras, queda un token zombi en el navegador. El 200
(`{ loggedOut: true, scope }`) confirma la revocación, no sustituye el
borrado local.

**Si falla:**

| Status | `error.code`         | `error.message`                        | Qué significa                                     | Qué hacer en la UI                   |
| ------ | -------------------- | -------------------------------------- | ------------------------------------------------- | ------------------------------------ |
| 401    | `UNAUTHORIZED`       | `Session already closed or token invalid` | La sesión ya estaba cerrada o el token no vale | Borra lo guardado y vuelve al login |
| 429    | `TOO_MANY_REQUESTS`  | `Too many attempts. Try again later`   | Rate limit                                          | Espera y reintenta                   |
| 503    | `SERVICE_UNAVAILABLE`| `The authentication service is unavailable` | Supabase no responde                          | Aviso genérico + reintentar          |
| 400    | `BAD_REQUEST`        | `Logout failed`                        | Respuesta inesperada de Supabase                  | Cierra la sesión local igualmente    |

---

## 7. Borrar la cuenta — `DELETE /api/auth/account`

Borra la cuenta del usuario en Supabase Auth. Sin body: el usuario se
identifica por su propio token.

```ts
const res = await fetch(`${API}/api/auth/account`, {
	method: 'DELETE',
	headers: { Authorization: `Bearer ${accessToken}` },
});
const body = await res.json(); // 200: { deleted: true, userId }
forgetSession(); // obligatorio, como en el logout
```

- **Irreversible**: usuario, sesiones y `user_metadata` desaparecen.
- **Idempotente**: si la cuenta ya no existía, responde éxito igual.
- **401** sin cabecera o con token inválido · **500** si el servidor no
  tiene `SUPABASE_SERVICE_ROLE_KEY` (fallo de configuración, no del
  usuario: muéstralo como error genérico).
- Pide confirmación explícita en la UI antes de llamar (p. ej. escribir
  el email o doble confirmación): no hay forma de deshacerlo.

**Si falla:**

| Status | `error.code`         | `error.message`                             | Qué significa                                   | Qué hacer en la UI                 |
| ------ | -------------------- | ------------------------------------------- | ----------------------------------------------- | ----------------------------------- |
| 401    | `UNAUTHORIZED`       | `Missing Authorization header` / `Invalid or expired token` | Sin cabecera o con un token que no vale | Vuelve al login |
| 500    | `INTERNAL_ERROR`     | `Account deletion failed`                   | El borrado falló en Supabase                    | Aviso genérico + reintentar         |
| 500    | `INTERNAL_ERROR`     | `Service configuration error`               | Al servidor le falta `SUPABASE_SERVICE_ROLE_KEY` | Aviso genérico (no es culpa del usuario) |
| 503    | `SERVICE_UNAVAILABLE`| `The authentication service is unavailable` | Supabase no responde                             | Aviso genérico + reintentar         |

---

## 8. Ajustes (tema y avatar)

El login y `/me` ya devuelven `user.theme` y `user.avatar`, así que al
autenticar la configuración queda lista sin peticiones extra. La página
de ajustes solo necesita dos rutas para leer y guardar.

**Leer** (`GET /api/auth/settings`): recarga tras entrar o al abrir la
página de ajustes.

```ts
const res = await fetch(`${API}/api/auth/settings`, {
	headers: { Authorization: `Bearer ${accessToken}` },
});
const { theme, avatar } = (await res.json()).data;
// theme: "cyan" | … | null · avatar: { shape, eyes, color } | null
```

Si vienen `null` (cuentas anteriores a los ajustes), cae a los valores
locales: `cyan` / `Cube` / `Slant` / `mono`.

**Guardar** (`PATCH /api/auth/settings`): envía solo lo que cambie, al
menos un campo.

```ts
await fetch(`${API}/api/auth/settings`, {
	method: 'PATCH',
	headers: {
		Authorization: `Bearer ${accessToken}`,
		'Content-Type': 'application/json',
	},
	body: JSON.stringify({ theme, avatar: { shape, eyes, color } }),
});
```

Correspondencia con el frontend (`src/data/themes.ts`, `src/data/eye.ts`):

| API            | Frontend                    | Valores                                                                                                      |
| -------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `theme`        | `ThemeId` (`ll.theme`)      | `cyan`, `magenta`, `lime`, `amber`, `crimson`, `violet`, `acid`, `mono`                                      |
| `avatar.shape` | `EyeShape` (`ll.eye.shape`) | `Circle`, `Cube`, `Pill`, `Hexagon`, `Hex flat`, `Star`, `Heart`, `Flower`, `Sun`, `Diamond`, `Egg`, `Ghost` |
| `avatar.eyes`  | `EyeLook` (`ll.eye.look`)   | `Slant`, `Dots`, `Squares`, `Almonds`, `Rings`, `Hearts`, `Sparkles`, `Stars`, `Diamonds`                    |
| `avatar.color` | `ThemeId` (solo el avatar)  | Los mismos 8 de `theme`: pinta el avatar **sin** cambiar el tema de la página                                  |

⚠️ Los identificadores distinguen mayúsculas (`Hex flat` lleva espacio)
y el avatar debe ir **completo** (`shape` + `eyes` + `color`): un
`avatar` a medias es 400. Y "reducción de movimiento" (`ll.motion`)
**no** pasa por aquí a propósito: vive solo en el frontend.

El `level` no se envía nunca por aquí (400): lo calcula el servidor
al registrar cada partida (§12) y el perfil solo lo lee.

---

## 9. Perfil público — `GET /api/users/:id`

Perfil de cualquier piloto sin exponer su correo: `id`, `name`,
`theme`, `avatar` (con `color`), `level`, `avatarUrl` y `createdAt`.
Sin fila en `profiles`, valores por defecto (`theme`/`avatar` a null,
`level: 1`).

```ts
const res = await fetch(`${API}/api/users/${pilotId}`, {
  headers: { Authorization: `Bearer ${accessToken}` },
});
// 200: { id, name, theme, avatar, level, avatarUrl, createdAt }
// 404 si el piloto no existe · 401 sin sesión válida
```

Es lo que abre el frontend al pulsar un nombre en el chat, el ranking
o la lista de amigos. Para el propio piloto coincide con `/me` sin el
correo ni `lastSignInAt`.

---

## 10. Editar perfil — `PATCH /api/auth/profile`

Cambia el nombre visible y/o el correo del portador del token. Al
menos un campo; objeto estricto.

```ts
await fetch(`${API}/api/auth/profile`, {
  method: 'PATCH',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ name, email }), // name: 1–50 · email válido
});
// 200: { user, emailConfirmationRequired }
```

Reglas:

- `name` es **único** entre pilotos (409 `This name is already taken`
  si lo tiene otro; la comparación ignora mayúsculas).
- `email` se normaliza a minúsculas; duplicado de otra cuenta → 409.
- Si el proyecto exige confirmar el cambio de email, el correo no se
  aplica hasta la confirmación: la respuesta trae
  `emailConfirmationRequired: true` y el `user` conserva el anterior.
  No pintes el nuevo como confirmado antes de tiempo.
- Cambiar el correo **no** invalida la sesión.

---

## 11. Foto de avatar — `POST` / `DELETE /api/auth/avatar`

La foto vive en el bucket `avatars` de Storage (lectura pública) y la
subida la media el backend. `multipart/form-data` con el campo `file`:
JPEG, PNG o WebP de 2 MB como máximo. Al reemplazar se borra la
anterior; al borrar (`DELETE`) se responde `{ avatarUrl: null }`.

```ts
const form = new FormData();
form.append('file', file); // File/Blob del <input type="file">
const res = await fetch(`${API}/api/auth/avatar`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${accessToken}` },
  body: form, // sin Content-Type manual: lo pone el navegador con el boundary
});
const { avatarUrl } = (await res.json()).data; // URL pública y estable
```

- 400 sin fichero o con MIME no permitido · 413 si pasa de 2 MB.
- Comprime en el cliente antes de enviar.
- `user.avatarUrl` (en `/me` y en el perfil público) es `null` cuando
  el piloto usa avatar generado.

---

## 12. Nivel del piloto

El `user.level` (entero ≥ 1) lo calcula el servidor al registrar cada
partida (`totalScore` acumulado contra umbrales fijos): el cliente
**solo lo lee y lo pinta** (`LEVEL 01`, …). Nunca se envía en
`PATCH /api/auth/settings` (400) ni se calcula en el frontend. Una
cuenta nueva empieza en `1`; tras recargar el perfil se refleja la
subida.

---

## 13. Amigos

Las amistades funcionan **con solicitud**: enviar no hace amigos al
instante, deja un pendiente que la otra parte acepta (o rechaza). Los
tres grupos llegan ya particionados, cada uno con perfiles completos
(listos para pintar nombre, email y avatar).

```ts
// Listar todo de una vez
const res = await fetch(`${API}/api/friends`, {
	headers: { Authorization: `Bearer ${accessToken}` },
});
const { friends, incoming, outgoing } = (await res.json()).data;
```

```ts
// Descubrir a quién añadir (mínimo 2 caracteres; vacía sin resultados)
const search = await fetch(
	`${API}/api/users?search=${encodeURIComponent(texto)}&limit=10`,
	{ headers: { Authorization: `Bearer ${accessToken}` } },
);
const { users } = (await search.json()).data; // User[] con la misma forma
```

```ts
// Enviar solicitud (201 creada · 200 si ya había una entrante y se aceptó)
await fetch(`${API}/api/friends`, {
	method: 'POST',
	headers: {
		Authorization: `Bearer ${accessToken}`,
		'Content-Type': 'application/json',
	},
	body: JSON.stringify({ friendId }),
});

// Aceptar una entrante
await fetch(`${API}/api/friends/${friendId}/accept`, {
	method: 'POST',
	headers: { Authorization: `Bearer ${accessToken}` },
});

// Rechazar, cancelar o desfacer (siempre 200, incluso sin fila)
await fetch(`${API}/api/friends/${friendId}`, {
	method: 'DELETE',
	headers: { Authorization: `Bearer ${accessToken}` },
});
```

| Situación                                | Respuesta | Qué hacer en la UI                      |
| ---------------------------------------- | --------- | --------------------------------------- |
| Solicitud creada                         | 201       | "Solicitud enviada"                     |
| Ya existía una entrante (se acepta sola) | 200       | "¡Ya sois amigos!"                      |
| A uno mismo                              | 400       | No ofrecer el botón en el propio perfil |
| Ya amigos o ya enviada                   | 409       | Mostrar el estado real en vez del botón |
| Destino inexistente                      | 404       | Error genérico                          |
| Aceptar sin pendiente entrante           | 404       | No mostrar "aceptar" donde no toca      |

Los mensajes exactos de cada uno (`You are already friends with this
user`, `No pending friend request from this user`, …) y **por qué**
ocurren, en [API.md](API.md) §35 (catálogo de errores).

---

## 14. Grupos

Los grupos son conversaciones de varios: se crean con un nombre y una
lista de invitados, sin solicitud previa. Cualquiera puede crear uno
(`POST /api/groups`) y cualquier miembro puede añadir a otros
(`POST /api/groups/:groupId/members`).

**Quien crea el grupo es su administrador** (`adminId` en el grupo): es
el único que puede eliminarlo (`DELETE /api/groups/:groupId`) y el
único que puede salir de él sin disolver el grupo.

```ts
// Crear un grupo con dos invitados (201; el creador ya queda dentro;
// hace falta al menos otro miembro además de uno mismo)
const created = await fetch(`${API}/api/groups`, {
	method: 'POST',
	headers: {
		Authorization: `Bearer ${accessToken}`,
		'Content-Type': 'application/json',
	},
	body: JSON.stringify({ name: 'Equipo frontend', memberIds: [idA, idB] }),
});
const { id: groupId, adminId } = (await created.json()).data;

// Mis grupos con sus miembros (perfiles User completos) y su adminId
const mine = await fetch(`${API}/api/groups`, {
	headers: { Authorization: `Bearer ${accessToken}` },
});
const { groups } = (await mine.json()).data; // ChatGroup[]

// Invitar a alguien más (200 con el grupo actualizado;
// idempotente si ya era miembro)
// Los conectados reciben { type: 'member_added', groupId, name, userId, addedBy }
await fetch(`${API}/api/groups/${groupId}/members`, {
	method: 'POST',
	headers: {
		Authorization: `Bearer ${accessToken}`,
		'Content-Type': 'application/json',
	},
	body: JSON.stringify({ userId: idC }),
});

// Salir del grupo (tu propio UUID; 200 { removed: true },
// también idempotente; si es el administrador, el grupo se disuelve)
// Los conectados reciben { type: 'member_removed', groupId, name, userId, removedBy }
await fetch(`${API}/api/groups/${groupId}/members/${myId}`, {
	method: 'DELETE',
	headers: { Authorization: `Bearer ${accessToken}` },
});

// Eliminar el grupo (solo el administrador; 200 { deleted: true })
// Los miembros conectados por WS reciben { type: 'group_deleted', groupId, name }
if (adminId === myId) {
	await fetch(`${API}/api/groups/${groupId}`, {
		method: 'DELETE',
		headers: { Authorization: `Bearer ${accessToken}` },
	});
}
```

| Situación                    | Respuesta              | Qué hacer en la UI                  |
| ---------------------------- | ---------------------- | ----------------------------------- |
| Grupo creado                 | 201                    | Abrir el grupo recién creado        |
| Invitado que ya era miembro  | 200                    | Tratarlo como éxito, sin error      |
| Sacar a quien no era miembro | 200 `{ removed: true }`| Tratarlo como éxito, sin error      |
| No eres miembro del grupo    | 404                    | Ocultar el grupo / pedir invitación |
| Invitado inexistente         | 404                    | Error genérico                      |
| Nombre o UUID inválido       | 400                    | Validar antes de enviar             |
| Quieres borrar el grupo y no eres su administrador | 403 | Ocultar el botón de borrar |
| Quieres borrar el grupo y no eres miembro | 404   | Tratarlo como grupo inexistente     |

Escribir en el grupo usa el mismo WebSocket del chat: el frame `send`
acepta `to` con el UUID del grupo y el `message` entrante lleva `to`
con ese UUID. El historial se lee con
`GET /api/groups/:groupId/messages` (mismo `?before&limit` que el
1:1). Detalle en [CHAT.md](CHAT.md).

Los mensajes exactos de cada error de grupo (`Group not found`,
`Only the group admin can delete the group`, …) y **por qué** ocurren,
en [API.md](API.md) §35 (catálogo de errores).

---

## 15. Chat con un amigo

> Guía completa (arquitectura, protocolo, reconexión, historial y
> límites de producción) en [CHAT.md](CHAT.md). Aquí el resumen.

WebSocket en tiempo real sobre el mismo servidor (`/api/chat`), con
historial persistido. El token **no** va en la URL: se envía en el
primer frame tras conectar.

```ts
const ws = new WebSocket(
	'wss://transcendence-backend-6pzf.onrender.com/api/chat',
);
ws.send(JSON.stringify({ type: 'auth', token: accessToken }));
ws.send(JSON.stringify({ type: 'send', to: friendId, body: 'hola' }));

ws.onmessage = (event) => {
	const frame = JSON.parse(event.data);
	if (frame.type === 'message') paintMessage(frame); // { id, from, to, body, at }
	if (frame.type === 'sent') markAsDelivered(frame); // { to, id, at }
	if (frame.type === 'error') handleChatError(frame.code); // BAD_FRAME, UNAUTHORIZED, NOT_FRIENDS, INTERNAL_ERROR
};
```

- Solo se puede escribir a **amigos aceptados**; si no, llega
  `{ type: "error", code: "NOT_FRIENDS" }` y nada se guarda.
- Si el amigo no está conectado, el mensaje queda guardado: se lee
  con `GET /api/chat/:userId/messages` (`?before=<iso>&limit=<1-100>`,
  defecto 50 últimos, en ascendente).
- Para la lista de chats, una sola llamada basta:
  `GET /api/chat/conversations` devuelve por cada amigo su último
  mensaje (`null` si el hilo está vacío), ordenados por recencia.
- Ante cierre del socket, **reconectar con backoff** (en Render el
  plan gratuito apaga el servicio a los 15 min sin tráfico).
- Un `body` de más de 1000 caracteres se rechaza; el objeto del frame
  es estricto.

---

## 16. Caducidad y refresco

`session.expiresIn` dice en segundos cuánto vive el `accessToken`
(hoy 3600) y `expiresAt` el instante Unix de caducidad.

> **Aún no hay endpoint de refresco.** Cuando el token caduque, hay que
> volver a hacer login. El `refreshToken` se devuelve ya para no romper
> el contrato cuando llegue el endpoint.

---

## 17. Dónde guardar los tokens

- **Nunca** en código, logs ni URLs.
- Mínimo aceptable: `localStorage` (persiste entre visitas; vulnerable a
  XSS como todo el JS de la página).
- Mejor: memoria de la app + `refreshToken` en cookie `HttpOnly`
  (cuando exista el endpoint de refresco).
- El `name` y el `email` del `user` sí pueden ir a tu store de estado sin
  problema: no son secretos.

---

## 18. Desarrollo local

1. Levanta el backend: `npm run start:dev` en `backend/` (puerto 3000).
2. Tu frontend ya está permitido: el `.env` local incluye
   `http://localhost:5500` (el del frontend en dev), `:5173` y `:8080` en `CORS_ORIGIN`.
   El **5500** es el puerto del frontend de este proyecto
   (`npm run dev`, ver el `docs/USO.md` del repo del frontend): sin
   él en la lista, el navegador bloquea lo que el frontend le pida al
   backend desde el cliente. Si usas otro puerto, dilo y se añade.
3. Para probar contra producción, apunta `API` a la URL de Render.

⚠️ **Coordinación CORS**: en producción solo responde a los orígenes de
`CORS_ORIGIN`. Cuando el frontend tenga dominio definitivo, avisa para
fijarlo en Render (variables en [DEPLOY.md](DEPLOY.md) §2); hasta
entonces, todo origen ajeno recibe 401 de CORS
sin llegar a la API.

---

## 19. Notas de Supabase (para que nada sorprenda)

- La autenticación la provee Supabase Auth; este backend es un proxy con
  validación, modelos propios y mensajes unificados. El frontend **nunca**
  habla con Supabase directamente: no necesita su URL ni su anon key
  (conexión y política de keys en [SUPABASE.md](SUPABASE.md) §§1–3).
- La **confirmación por email está desactivada**: el registro devuelve
  sesión inmediata. Si se activa, el registro pasará a devolver
  `session: null` + `emailConfirmationRequired: true` (ya contemplado
  en §2).
- Los mensajes de error (`error.message`) van en inglés y pueden
  cambiar; el `error.code` es lo estable. No compares mensajes en el
  cliente.
- El login traduje los códigos de Supabase a los del contrato
  (`INVALID_CREDENTIALS`, `EMAIL_NOT_CONFIRMED`, `ACCOUNT_DISABLED`,
  …). Los códigos del proveedor se han comprobado contra este proyecto
  y, si alguna vez GoTrue cambia, el texto del proveedor se usa como
  red de seguridad (ver `mapLoginError` en `src/auth/auth.service.ts`).
- Un email inexistente y una contraseña mal puesta devuelven **el mismo
  código y el mismo mensaje** a propósito: distinguirlos permitiría
  enumerar las cuentas registradas.
