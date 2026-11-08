# Perfil del piloto — guía de configuración

Cómo se configura cada parte del usuario: qué campos tiene, quién
puede cambiarlos y con qué ruta. Si buscas el contrato ruta por ruta,
está en [API.md](API.md); el manual de autenticación, en
[AUTH.md](AUTH.md).

## 1. El modelo `User`

Es lo que devuelven el login, el registro (`user`), `GET /api/auth/me`
y la búsqueda (ver [API.md](API.md) §30, tabla de modelos):

| Campo         | Tipo                | Quién lo escribe | Cómo se cambia                                  |
| ------------- | ------------------- | ---------------- | ----------------------------------------------- |
| `id`          | UUID                | Supabase Auth    | No cambia nunca                                 |
| `email`       | string              | El piloto        | `PATCH /api/auth/profile` (§4)                  |
| `name`        | string \| null      | El piloto        | `PATCH /api/auth/profile` (§4). **Único**       |
| `theme`       | ThemeId \| null     | El piloto        | `PATCH /api/auth/settings` (§5)                 |
| `avatar`      | `{shape,eyes,color}` \| null | El piloto | `PATCH /api/auth/settings` (§5)                |
| `level`       | entero ≥ 1          | **Solo el servidor** | Al registrar partidas (§7). Nunca se envía  |
| `avatarUrl`   | string \| null      | El piloto (foto) | `POST` / `DELETE /api/auth/avatar` (§6)         |
| `createdAt`   | ISO 8601            | Supabase Auth    | No cambia                                       |
| `lastSignInAt`| ISO 8601 \| null    | Supabase Auth    | La actualiza cada login                         |

Valores por defecto en cuentas sin fila en `profiles`: `theme` y
`avatar` a `null` (el frontend cae a `cyan` / `Cube` / `Slant` /
`mono`), `level: 1`, `avatarUrl: null`. El perfil público
(`GET /api/users/:id`) es lo mismo sin `email` ni `lastSignInAt`.

## 2. Alta: registro

`POST /api/auth/register` con `{ email, password, name }`:

- `email`: formato válido, se normaliza a minúsculas. Duplicado → 409.
- `password`: 6–200 caracteres con minúscula, mayúscula y número.
- `name`: visible, 1–50 caracteres tras recortar. **Único entre
  pilotos** (comparación insensible a mayúsculas): si lo tiene otro →
  409 `This name is already taken`, igual que con el email duplicado.

El registro deja la fila de `profiles` creada (nombre + `level: 1`),
así el perfil público existe desde el primer día. Responde 201 con
`{ user, session, emailConfirmationRequired }`.

## 3. Entrada: login

`POST /api/auth/login` acepta **email o nombre de usuario**
(exactamente uno) más `password`:

```json
{ "email": "ada@example.com", "password": "…" }
// o
{ "username": "Ada Lovelace", "password": "…" }
```

Sin ninguno de los dos, o con los dos a la vez: 400. Un identificador
desconocido responde igual que una contraseña mala (401
`INVALID_CREDENTIALS`): no revela si la cuenta existe.

## 4. Nombre y correo — `PATCH /api/auth/profile`

Cambia el nombre visible y/o el correo del portador del token. Body
JSON estricto, al menos un campo:

```json
{ "name": "Ada L.", "email": "nueva@example.com" }
```

- `name`: 1–50 caracteres. Se comprueba contra todos los pilotos
  (409 si está cogido); se escribe en Auth y en `profiles`, en ese
  orden.
- `email`: se normaliza a minúsculas; duplicado de otra cuenta → 409.
  Lo aplica el proveedor con su política de confirmación: si la exige,
  el correo no cambia hasta confirmarse y la respuesta trae
  `emailConfirmationRequired: true` (el `user` conserva el anterior:
  no lo pintes como verificado). Cambiar el correo **no** invalida la
  sesión.

Responde 200 con `{ user, emailConfirmationRequired }`.

## 5. Tema y avatar generado — `PATCH /api/auth/settings`

Guarda `theme` y/o `avatar` (al menos uno, objeto estricto). El avatar
debe venir **completo**:

```json
{ "theme": "violet", "avatar": { "shape": "Cube", "eyes": "Slant", "color": "violet" } }
```

- `theme` pinta **toda la interfaz** (`cyan`, `magenta`, `lime`,
  `amber`, `crimson`, `violet`, `acid`, `mono`).
- `avatar.color` usa los mismos 8 valores pero **solo pinta el
  avatar**: nunca cambia `theme`.
- La ruta fusiona con lo guardado: un PATCH parcial no borra lo no
  enviado. Responde 200 con los ajustes finales.
- El `level` no se acepta por aquí (400): solo lo sube el servidor.

Para recargar sin escribir: `GET /api/auth/settings`.

## 6. Foto de perfil — `POST` / `DELETE /api/auth/avatar`

La foto vive en el bucket `avatars` de Supabase Storage (lectura
pública) y la subida la media el backend:

```ts
const form = new FormData();
form.append('file', file); // JPEG, PNG o WebP, máximo 2 MB
const res = await fetch(`${API}/api/auth/avatar`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${accessToken}` },
  body: form, // sin Content-Type manual: lo pone el navegador
});
const { avatarUrl } = (await res.json()).data; // URL pública y estable
```

- El backend valida MIME y tamaño, la guarda como
  `<userId>/<uuid>.<ext>` (nunca con datos del usuario), borra la
  anterior y guarda la ruta en el perfil (`avatarUrl` aparece en `/me`
  y en el perfil público; `null` = avatar generado).
- `DELETE /api/auth/avatar` la quita (idempotente, responde
  `{ avatarUrl: null }`).
- Errores: 400 (sin fichero o MIME no permitido), 413 (más de 2 MB),
  500 (fallo de subida), 401 sin token.
- El bucket y sus policies se aplican una vez con
  `supabase/storage-avatars.sql` (ver [DEPLOY.md](DEPLOY.md) §2).

## 7. Nivel del piloto

El `level` (entero ≥ 1) lo calcula el servidor al registrar cada
partida (`POST /api/matches`): compara el `totalScore` acumulado con
estos umbrales y persiste el nivel si sube:

| `totalScore` | Nivel |
| ------------ | ----- |
| 0            | 1     |
| 100.000      | 2     |
| 300.000      | 3     |
| 750.000      | 4     |
| 1.500.000    | 5     |
| 3.000.000    | 6     |

El cliente **solo lo lee y lo pinta** (p. ej. `LEVEL 01`). Tras
recargar el perfil se refleja la subida. Una cuenta nueva empieza en
`1`.

## 8. Errores típicos al configurar el perfil

| Qué haces | Qué recibes | Qué significa |
| --------- | ----------- | ------------- |
| Registrarte con email existente | 409 `This email is already registered` | Inicia sesión en vez de registrarte |
| Registrarte con nombre cogido | 409 `This name is already taken` | Pide otro nombre (da igual mayúsculas) |
| Cambiar al nombre de otro | 409 `This name is already taken` | Elige otro nombre |
| Cambiar al email de otro | 409 `This email is already registered` | Usa otro correo |
| Login con identificador inexistente | 401 `INVALID_CREDENTIALS` | Igual que contraseña mala: no revela nada |
| Enviar `level` en settings | 400 `BAD_REQUEST` | El nivel solo lo sube el servidor |
| Avatar incompleto | 400 `BAD_REQUEST` | El avatar debe llevar `shape` + `eyes` + `color` |
| Foto de más de 2 MB | 413 `Avatar file is too large (max 2 MB)` | Comprime en el cliente |
| Ver perfil ajeno inexistente | 404 `User not found` | Revisa el UUID |

Detalle de cada ruta y mensaje en [API.md](API.md) §35 (catálogo de
errores) y el manual de uso en [AUTH.md](AUTH.md).
