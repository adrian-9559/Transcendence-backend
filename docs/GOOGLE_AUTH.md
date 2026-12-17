# Entrar con Google — guía completa

Cómo funciona la autenticación con Google en este backend, cómo
activarla y cómo integrarla desde el frontend. Si buscas el resto de
la autenticación (registro, login con contraseña, sesiones, perfil),
está en [AUTH.md](AUTH.md); la referencia ruta por ruta, en
[API.md](API.md).

URLs base:

| Entorno    | Base                                              |
| ---------- | ------------------------------------------------- |
| Local      | `http://localhost:3000`                           |
| Producción | `https://transcendence-backend-6pzf.onrender.com` |

> Ramas: este flujo vive en `feature/auth-google` (desde `develop`).
> Sin el proveedor Google activado en Supabase (§2), los endpoints
> responden 503: no es un fallo del cliente.

---

## 1. Cómo funciona

```
frontend (Google Identity Services)  →  idToken de Google
frontend  →  POST /api/auth/google { idToken }  →  backend
backend   →  Supabase signInWithIdToken({ provider: 'google' })
Supabase  →  verifica el idToken con Google, crea la cuenta si es
              la primera vez y devuelve la sesión
backend   →  200 { user, session }  →  guardas los tokens
```

Puntos clave:

- El frontend **nunca** habla con Supabase directamente: no necesita
  su URL ni su anon key. Solo necesita el **Client ID de Google**
  (público) para el botón de Google y esta API.
- El backend es un proxy _stateless_: tras el canje devuelve los dos
  tokens (JWT de Supabase) y a partir de ahí todo funciona igual que
  con el login con contraseña (`Authorization: Bearer <accessToken>`,
  `GET /api/auth/me`, logout, etc. — ver [AUTH.md](AUTH.md) §§4–6).
- Google ya verificó el email, así que **no hay**
  `emailConfirmationRequired`: la respuesta siempre trae sesión (o
  error).
- Hay dos flujos: **idToken** (recomendado, botón de Google sin salir
  de la página, §4) y **redirect** (clásico, §5). Ambos acaban con la
  misma sesión.

---

## 2. Activación (una sola vez)

### 2.1. En Google Cloud Console

1. Crea (o reutiliza) un proyecto en
   [Google Cloud Console](https://console.cloud.google.com/).
2. **APIs y servicios → Pantalla de consentimiento de OAuth**:
   rellena nombre de la app, correo de asistencia y añade los
   _scopes_ `openid`, `email` y `profile`.
3. **APIs y servicios → Credenciales → Crear credenciales → ID de
   cliente de OAuth**:
   - Tipo de aplicación: **Aplicación web**.
   - **Orígenes de JavaScript autorizados**: los orígenes del
     frontend, p. ej. `http://localhost:5500` y el dominio de
     producción.
   - **URIs de redirección autorizados**: solo si usas el flujo
     redirect (§5): la URL de callback de Supabase,
     `https://<tu-proyecto>.supabase.co/auth/v1/callback`.
4. Guarda el **Client ID** (va al frontend) y el **Client Secret**
   (va a Supabase, nunca al frontend).

### 2.2. En Supabase Dashboard

1. **Authentication → Providers → Google → Enabled**.
2. Pega el **Client ID** y el **Client Secret** de Google.
3. Guarda. Desde ese momento el canje funciona.

### 2.3. En el backend

**No requiere variables nuevas** (el secreto de Google vive en
Supabase, no aquí). Ver `.env.example`. Lo único que debe existir:

- `SUPABASE_URL` y `SUPABASE_ANON_KEY` (como siempre).
- `SUPABASE_SERVICE_ROLE_KEY` (recomendada): sin ella, la fila de
  `profiles` de una cuenta nueva de Google se crea de forma perezosa
  al primer `PATCH` en vez de al entrar (el login no se bloquea).

### 2.4. En el frontend

- El **Client ID de Google** (público, sin problema en exponerlo).
- La URL base de esta API (`API` en los ejemplos).

---

## 3. Contrato del backend

### 3.1. `POST /api/auth/google` — canjear el idToken

**Enviar** (JSON, objeto estricto):

| Campo     | Reglas                                                                                  |
| --------- | --------------------------------------------------------------------------------------- |
| `idToken` | Obligatorio. El JWT que devuelve Google Identity Services. 1–8000 caracteres             |
| `name`    | Opcional. Nombre visible deseado (1–50). Solo se usa en la **primera** entrada (§3.3)    |

```ts
const res = await fetch(`${API}/api/auth/google`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({ idToken }), // o { idToken, name }
});
const body = await res.json();
```

**Recibir** (200): `{ user, session }` con exactamente la misma forma
que el login ([AUTH.md](AUTH.md) §3):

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
			"createdAt": "2026-…",
			"lastSignInAt": "2026-…"
		},
		"session": {
			"accessToken": "eyJhbGciOi…",
			"refreshToken": "v1-abc123…",
			"tokenType": "bearer",
			"expiresIn": 3600,
			"expiresAt": 1791301320
		}
	},
	"error": null
}
```

Guarda `user` y `session` igual que tras el login y sigue con el flujo
normal ([AUTH.md](AUTH.md) §§4–5).

**Mismo correo, misma cuenta.** Si ese correo ya tenía cuenta creada
con contraseña, Supabase enlaza la identidad de Google a esa cuenta y
la sesión que devuelve es la del usuario **antiguo**: no se crea una
cuenta duplicada y a partir de ahí se puede entrar por Google o por
contraseña ([AUTH.md](AUTH.md) §3). Cuando Supabase no puede unificar
(p. ej. el correo de la cuenta antigua estaba sin confirmar), el
backend lo resuelve: verifica el `idToken` contra Google, confirma ese
correo y reintenta el canje. Solo si aun así no se unifica responde
`409 CONFLICT` (§3.4) en lugar de un `401` engañoso.

### 3.2. `GET /api/auth/google/url` — URL de consentimiento

Para el flujo redirect (§5). Query opcional `redirectTo` (a dónde
vuelve Supabase con la sesión).

```ts
const res = await fetch(
	`${API}/api/auth/google/url?redirectTo=${encodeURIComponent('https://app.example.com/callback')}`,
);
const { url } = (await res.json()).data;
window.location.href = url; // redirige a Google
```

**Recibir** (200): `{ url }` (URL de `accounts.google.com` con los
parámetros ya puestos). Sin `redirectTo` se usa el configurado en
Supabase.

### 3.3. Regla del nombre visible

El nombre sigue la misma unicidad que el registro, pero **sin 409**:
devolver un conflicto dejaría la cuenta de Google recién creada sin
perfil. Orden de preferencia en la primera entrada:

1. `name` del body (si se envió).
2. El nombre que trae Google (`user_metadata.full_name` o `name`,
   recortado a 50).
3. El prefijo del email (`ada` de `ada@example.com`).
4. `null` (la cuenta entra igual; el nombre se fija después en
   `PATCH /api/auth/profile`).

Si el nombre elegido lo tiene otro piloto (comparación insensible a
mayúsculas en Auth y en `profiles`), se deriva uno libre:
`<nombre> <4 primeros del id>` (p. ej. `Ada Lovelace a1b2`). Si hasta
el derivado está cogido (casi imposible), se entra con nombre `null`.
En entradas posteriores el nombre **no** se toca: lo manda el perfil.

### 3.4. Catálogo de errores

Decide el mensaje por el **código** (`error.code`), no por el texto.

| Status | `error.code`          | Cuándo sale | Qué hacer en la UI |
| ------ | --------------------- | ----------- | ------------------ |
| 400    | `BAD_REQUEST`         | Body sin `idToken`, `idToken` vacío o campo desconocido (`details` trae el detalle) | Error de integración: revisar el envío |
| 401    | `UNAUTHORIZED` (`Google sign-in failed`) | El `idToken` es falso, manipulado o de otro Client ID | "No hemos podido entrar con Google, inténtalo de nuevo" (pide un token fresco) |
| 401    | `UNAUTHORIZED` (`Google sign-in expired. Try again`) | El `idToken` caducó (viven ~1 h) | Reintentar el flujo de Google para obtener otro |
| 409    | `CONFLICT`            | El correo ya tiene una cuenta y Supabase no logró unificarla con Google (§3.1) | "Ese correo ya tiene cuenta: entra con tu contraseña" |
| 429    | `TOO_MANY_REQUESTS`   | Rate limit de Supabase | "Demasiados intentos, espera un momento" |
| 503    | `SERVICE_UNAVAILABLE` | Proveedor Google no activado en Supabase, o Supabase caído | Aviso genérico + reintentar; si persiste, avisar al equipo (es configuración) |
| 500    | `INTERNAL_ERROR`      | Respuesta incompleta del proveedor (sin usuario o sin sesión) | "Algo ha ido mal, inténtalo más tarde" |

```ts
const body = await res.json();
if (!body.success) {
	switch (body.error.code) {
		case 'BAD_REQUEST':
			return 'Error de integración con Google'; // + body.error.details
		case 'UNAUTHORIZED':
			return 'No hemos podido entrar con Google, inténtalo de nuevo';
		case 'CONFLICT':
			return 'Ese correo ya tiene cuenta: entra con tu contraseña';
		case 'TOO_MANY_REQUESTS':
			return 'Demasiados intentos, espera un momento';
		default:
			return 'El servicio no está disponible, inténtalo más tarde';
	}
}
```

---

## 4. Integración recomendada (Google Identity Services)

El usuario no sale de tu página: el botón de Google devuelve un
`idToken` y lo canjeas aquí.

### 4.1. Botón de Google

Carga la librería GIS y renderiza el botón con tu Client ID:

```html
<script src="https://accounts.google.com/gsi/client" async></script>
<div id="google-button"></div>
```

```ts
// Al cargar la librería:
google.accounts.id.initialize({
	client_id: 'TU-GOOGLE-CLIENT-ID.apps.googleusercontent.com',
	callback: handleGoogle, // recibe { credential: idToken }
});
google.accounts.id.renderButton(document.getElementById('google-button'), {
	theme: 'outline',
	size: 'large',
	text: 'signin_with',
});
```

### 4.2. Canje en el backend

```ts
async function handleGoogle({ credential: idToken }: { credential: string }) {
	const res = await fetch(`${API}/api/auth/google`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ idToken }),
	});
	const body = await res.json();
	if (!body.success) return showGoogleError(body.error);
	// Éxito: igual que el login normal.
	saveSession(body.data.session);
	saveUser(body.data.user);
	navigateToApp();
}
```

### 4.3. Primera entrada con nombre elegido

Si tu alta pide el nombre visible **antes** de entrar con Google
(p. ej. pantalla previa "elige tu nombre de piloto"), envíalo:

```ts
body: JSON.stringify({ idToken, name: chosenName }),
```

Si Google trae otro nombre, el tuyo manda en la primera entrada.
Después, el nombre solo cambia en `PATCH /api/auth/profile`.

---

## 5. Integración alternativa (redirect clásico)

Para clientes sin GIS (o que prefieren el flujo OAuth de toda la
vida):

1. Pide la URL al backend (§3.2) y redirige allí:
   `window.location.href = url`.
2. El usuario acepta en Google; Google devuelve a Supabase
   (`.../auth/v1/callback`) y Supabase devuelve al `redirectTo` con
   la sesión en el **fragmento** (`#access_token=…&refresh_token=…`).
3. Tu página de callback lee el fragmento y guarda la sesión:

```ts
// En la página de callback (p. ej. /callback):
const hash = new URLSearchParams(window.location.hash.slice(1));
const accessToken = hash.get('access_token');
const refreshToken = hash.get('refresh_token');
if (!accessToken) return navigateToLogin('Google sign-in failed');
// Opcional: valida contra GET /api/auth/me y guarda.
saveSession({ accessToken, refreshToken });
window.location.hash = ''; // limpia los tokens de la URL
navigateToApp();
```

⚠️ Limpia el fragmento tras leerlo: los tokens en la URL quedan en el
historial del navegador.

---

## 6. Después de entrar

Todo lo de [AUTH.md](AUTH.md) §§4–8 vale tal cual:

- Cabecera `Authorization: Bearer <accessToken>` en cada petición
  privada; ante un 401, borra la sesión y manda al login.
- `GET /api/auth/me` para validar la sesión al arrancar.
- `POST /api/auth/logout` (revoca + borra local) y
  `DELETE /api/auth/account` (irreversible, pide confirmación).
- Ajustes (`GET`/`PATCH /api/auth/settings`), perfil
  (`PATCH /api/auth/profile`) y avatar: una cuenta de Google es un
  usuario más; nada la distingue después de entrar.

---

## 7. Seguridad

- El `idToken` vive ~1 hora y es de un solo uso lógico (caduca
  rápido): canjéalo en cuanto lo recibas; si llega caducado, pide otro
  a Google en vez de reintentar con el mismo.
- **Nunca** aceptes en tu backend un email "que dice Google" sin
  verificar: este flujo no lo hace — quien verifica es Supabase con
  `signInWithIdToken`. No implementes tu propia validación del JWT de
  Google en paralelo: dos verificadores son dos superficies de error.
- El Client ID de Google es público (va en el HTML); el Client Secret
  **jamás** sale de Supabase Dashboard. Este backend no lo conoce ni
  lo necesita.
- Los `refreshToken` no van a `localStorage` en claro si puedes
  evitarlo (ver [AUTH.md](AUTH.md) §17); el `idToken` de Google no se
  guarda en absoluto: tras el canje ya no sirve para nada.
- Un email inexistente y un token falso devuelven errores distintos
  (401 vs 401 con mensaje distinto, pero mismo código): no revelan si
  una cuenta existe. No distingas más en la UI.

---

## 8. Tests

```sh
# Solo Google:
NODE_OPTIONS=--experimental-vm-modules npx jest src/auth/auth.routes.spec.ts -t "google"
# Auth + modelos (incluye Google):
NODE_OPTIONS=--experimental-vm-modules npx jest src/auth/ src/models/
```

Los tests doblan Supabase (`signInWithIdToken`, `signInWithOAuth`):
no tocan la red. Casos cubiertos en `auth.routes.spec.ts`:

- 200 con `{ user, session }` y llamada a `signInWithIdToken` con
  `{ provider: 'google', token }`.
- 401 con token rechazado · 503 con proveedor desactivado · 400 sin
  `idToken` (sin llamar al proveedor).
- Unificación de cuentas (§3.1): 200 cuando el correo ya tenía cuenta
  (verifica el token con Google, confirma el correo y reintenta) ·
  401 si Google no verifica el token, si el correo no está verificado
  o si no hay nadie con ese correo · 409 si Supabase no unifica
  aunque se reintente.
- `GET /google/url`: 200 con `{ url }` y propagación de `redirectTo`.

El `tokeninfo` de Google va doblado con `jest.spyOn(global, 'fetch')`,
así que tampoco sale a la red.

El e2e real (botón de Google de verdad) se hace a mano: §9.

---

## 9. Checklist de puesta en marcha

- [ ] Proyecto en Google Cloud con pantalla de consentimiento
      (`openid`, `email`, `profile`) y Client ID web creado (§2.1).
- [ ] Orígenes JS autorizados: `http://localhost:5500` (+ dominio de
      producción); si hay redirect, URI de redirección de Supabase
      (`.../auth/v1/callback`).
- [ ] Proveedor Google **Enabled** en Supabase con Client ID + Secret
      (§2.2).
- [ ] `SUPABASE_SERVICE_ROLE_KEY` en el backend (recomendada, §2.3).
- [ ] Frontend: Client ID en el botón GIS + `POST /api/auth/google`
      (§4) o página de callback (§5).
- [ ] Prueba manual: entrar con una cuenta de Google nueva → 200 con
      `{ user, session }`, fila en `profiles` con el nombre de Google
      y nivel 1; segunda entrada → mismo usuario, sin duplicados.
- [ ] Prueba manual: nombre de Google ya cogido por otro piloto →
      entra igual con el nombre derivado, sin 409.
- [ ] Prueba manual: logout y `/me` con el token de Google (igual que
      con contraseña).

---

## 10. Preguntas frecuentes

**¿Puedo vincular Google a una cuenta que ya existe con contraseña?**
Sí, y es **el mismo usuario**. Si el correo coincide, Supabase enlaza
la identidad de Google a la cuenta existente (solo puede si el correo
está confirmado en ambos lados) y devuelve su sesión: la cuenta pasa a
tener dos formas de entrar y se conservan nombre, nivel, logros y
amigos. Cuando Supabase no puede unificar —típicamente porque el correo
de la cuenta antigua estaba sin confirmar— el backend lo resuelve solo:
verifica el `idToken` contra Google (`tokeninfo`), confirma ese correo
(ya lo acaba de verificar Google) y reintenta el canje. Solo si aun
así no se unifica responde `409 CONFLICT` (§3.4) para que la UI
ofrezca entrar con contraseña. Nunca se crea una segunda cuenta con el
mismo correo por esta ruta.

**¿Y si el correo de Google y el de la cuenta no coinciden?**
Son dos cuentas distintas y siguen siéndolo: el enlace se hace **por
correo**, que es la única prueba que comparten los dos proveedores.
Unificar por otro criterio sería una vía de robo de cuenta.

**¿Y si el usuario cambia su nombre o su foto en Google?**
El nombre solo se lee en la primera entrada; después lo manda
`PATCH /api/auth/profile`. La foto de Google no se importa: el avatar
lo manda `PATCH /api/auth/settings` o `POST /api/auth/avatar`.

**¿Necesito `GOOGLE_CLIENT_ID` en el `.env` del backend?**
No. Quien valida el `idToken` es Supabase (que guarda el Client ID
en su configuración del proveedor). El backend solo reenvía el token.

**¿Por qué no hay 409 si el nombre está cogido?**
Porque la cuenta de Google ya quedó creada en Supabase al canjear el
token: devolver un error dejaría una cuenta sin perfil y sin forma de
reintentar limpiamente. Se deriva un nombre libre y el usuario lo
cambia después si quiere.

**¿Caducidad y refresco?**
Vale lo de [AUTH.md](AUTH.md) §16: `expiresIn`/`expiresAt` mandan y
aún no hay endpoint de refresco. Cuando caduque el token, el flujo de
Google da uno nuevo sin pedir la contraseña (ventaja sobre el login
clásico).
