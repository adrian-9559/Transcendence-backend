# Recuperación de contraseña — guía completa

Cómo funciona el "he olvidado mi contraseña" en este backend, cómo
activarlo y cómo integrarlo desde el frontend. El resto de la
autenticación está en [AUTH.md](AUTH.md); la referencia ruta por
ruta, en [API.md](API.md).

URLs base:

| Entorno    | Base                                              |
| ---------- | ------------------------------------------------- |
| Local      | `http://localhost:3000`                           |
| Producción | `https://transcendence-backend-6pzf.onrender.com` |

> Ramas: este flujo vive en `feature/auth-password-recovery` (desde
> `develop`).

---

## 1. Cómo funciona

```
olvido  →  POST /api/auth/password/recover { email }
        →  200 { sent: true } (siempre, exista o no la cuenta)
        →  Supabase envía el email con el enlace (solo si existe)
clic en el enlace  →  Supabase verifica y redirige al callback
                      con la sesión en el fragmento
callback  →  lee #access_token  →  formulario de contraseña nueva
        →  POST /api/auth/password/reset { token, newPassword }
        →  200 { reset: true } + se revocan las demás sesiones
        →  login normal con la contraseña nueva
```

Puntos clave:

- El backend es un proxy _stateless_: no guarda tokens de
  recuperación. El token vive en el enlace del email y muere al usarse
  (los enlaces de Supabase caducan en ~1 h).
- La petición de envío **nunca revela si el email existe** (§3.3):
  siempre responde 200. Es la misma regla que el login (§seguridad
  en [AUTH.md](AUTH.md)).
- El reseteo exige el token del enlace (demuestra la propiedad del
  correo), así que **no pide la contraseña anterior**. Al resetear se
  revocan todas las demás sesiones del usuario: si alguien tenía una
  sesión robada, la pierde.
- La contraseña nueva sigue la **misma política que el registro**
  (mínimo 6 con minúscula, mayúscula y número).

---

## 2. Activación (una sola vez)

### 2.1. En Supabase Dashboard

1. **Authentication → URL Configuration**:
   - **Site URL**: la web del producto (p. ej.
     `https://tu-frontend.example.com`; en local,
     `http://localhost:3001`). Es el destino por defecto si el
     backend no manda `redirectTo`.
   - **Redirect URLs**: añade la página de callback del frontend
     (p. ej. `http://localhost:3001/callback`,
     `https://tu-frontend.example.com/callback`). Supabase rechaza
     cualquier `redirectTo` fuera de esta lista: es lo que impide
     usar el email para redirigir a sitios maliciosos.
2. **Authentication → Email Templates → Reset Password**: revisa el
   asunto y el texto (sale el nombre del proyecto). El enlace por
   defecto ya verifica el token y redirige al destino con la sesión
   en el fragmento (`#access_token=…&type=recovery`): **no cambies la
   variable del enlace** salvo que sepas lo que haces.
3. (Opcional) **Authentication → Rate Limits**: ajusta el límite de
   envío de emails si esperas picos (en el plan gratuito hay tope
   diario de SMTP).

### 2.2. En el backend

**No requiere variables nuevas** (el SMTP lo pone Supabase, no esta
API). Recomendada `SUPABASE_SERVICE_ROLE_KEY` (como siempre): sin
ella el reseteo responde 500, igual que el borrado de cuenta.

### 2.3. En el frontend

Dos páginas (pueden ser dos estados de la misma vista):

- **"He olvidado mi contraseña"**: un campo de email → §4.1.
- **Callback + contraseña nueva**: lee el fragmento del enlace y pide
  la contraseña dos veces → §4.2.

---

## 3. Contrato del backend

### 3.1. `POST /api/auth/password/recover` — pedir el email

```ts
const res = await fetch(`${API}/api/auth/password/recover`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({ email }), // + opcional redirectTo
});
const body = await res.json(); // 200: { sent: true }
```

| Campo        | Reglas                                                                 |
| ------------ | ---------------------------------------------------------------------- |
| `email`      | Obligatorio. Formato válido (se normaliza: trim + minúsculas)          |
| `redirectTo` | Opcional. URL completa del callback; debe estar en las Redirect URLs de Supabase (§2.1) |

### 3.2. `POST /api/auth/password/reset` — fijar la nueva

```ts
const res = await fetch(`${API}/api/auth/password/reset`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({ token, newPassword }),
});
const body = await res.json(); // 200: { reset: true }
// La contraseña ya cambió y las demás sesiones cayeron:
// manda al login para entrar con la nueva.
```

| Campo         | Reglas                                                                |
| ------------- | --------------------------------------------------------------------- |
| `token`       | Obligatorio. El `access_token` del fragmento del enlace (1–8000 caracteres) |
| `newPassword` | Obligatoria. Misma política que el registro (6+, minúscula, mayúscula y número) |

### 3.3. Catálogo de errores

Decide el mensaje por el **código** (`error.code`), no por el texto.

| Ruta | Status | `error.code` | Cuándo sale | Qué hacer en la UI |
| ---- | ------ | ------------ | ----------- | ------------------ |
| recover | 200 | — (`{ sent: true }`) | **Siempre**, exista o no la cuenta | "Si ese correo está registrado, te hemos enviado el enlace" (no prometas más) |
| recover | 400 | `BAD_REQUEST` | Email malformado, `redirectTo` no-URL o campo desconocido (`details` trae el detalle) | Error de formulario |
| recover | 429 | `TOO_MANY_REQUESTS` | Rate limit de Supabase | "Demasiados intentos, espera un momento" |
| recover | 503 | `SERVICE_UNAVAILABLE` | Supabase caído | Aviso genérico + reintentar |
| reset | 200 | — (`{ reset: true }`) | Contraseña cambiada y sesiones revocadas | Ir al login |
| reset | 400 | `BAD_REQUEST` | Sin token, contraseña débil o campo desconocido | Error de formulario (pinta la regla incumplida) |
| reset | 401 | `UNAUTHORIZED` (`Invalid or expired token`) | Token falso, manipulado o caducado (~1 h de vida) | "El enlace caducó o no vale: pide otro" + botón de reenvío |
| reset | 429 | `TOO_MANY_REQUESTS` | Rate limit | Espera y reintenta |
| reset | 500 | `INTERNAL_ERROR` | Al servidor le falta `SUPABASE_SERVICE_ROLE_KEY` o el proveedor falló de forma inesperada | Aviso genérico (no es culpa del usuario) |
| reset | 503 | `SERVICE_UNAVAILABLE` | Supabase caído | Aviso genérico + reintentar |

```ts
// Ejemplo: la pantalla de "he olvidado" nunca distingue casos.
const body = await res.json();
if (!body.success && body.error.code !== undefined) {
	switch (body.error.code) {
		case 'BAD_REQUEST':
			return 'Revisa el email escrito';
		case 'TOO_MANY_REQUESTS':
			return 'Demasiados intentos, espera un momento';
		default:
			return 'El servicio no está disponible, inténtalo más tarde';
	}
}
return 'Si ese correo está registrado, te hemos enviado el enlace';
```

---

## 4. Integración en el frontend

### 4.1. Pantalla "he olvidado mi contraseña"

```ts
async function requestRecovery(email: string) {
	const res = await fetch(`${API}/api/auth/password/recover`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			email,
			redirectTo: 'https://tu-frontend.example.com/callback',
		}),
	});
	// 200 siempre: mismo mensaje exista o no la cuenta.
	return 'Si ese correo está registrado, te hemos enviado el enlace';
}
```

⚠️ No cambies el mensaje según el caso: un "este correo no existe"
aquí anularía toda la protección (§3.3).

### 4.2. Callback + contraseña nueva

El enlace del email, tras pasar por Supabase, aterriza en tu
`redirectTo` con la sesión en el **fragmento**:

```
https://tu-frontend.example.com/callback#access_token=eyJ…&refresh_token=v1-…&type=recovery
```

```ts
// En la página de callback:
const hash = new URLSearchParams(window.location.hash.slice(1));
const token = hash.get('access_token');
window.location.hash = ''; // limpia los tokens de la URL
if (!token) return navigateToLogin('El enlace caducó o no vale: pide otro');

// Formulario de contraseña nueva (pídela dos veces y compara en local):
async function setNewPassword(newPassword: string) {
	const res = await fetch(`${API}/api/auth/password/reset`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ token, newPassword }),
	});
	const body = await res.json();
	if (!body.success) return showResetError(body.error);
	navigateToLogin('Contraseña cambiada: entra con la nueva');
}
```

⚠️ Limpia el fragmento tras leerlo: los tokens en la URL quedan en el
historial del navegador.

---

## 5. Seguridad

- **Sin enumeración**: el recover responde 200 siempre. El único
  observable (tiempo de respuesta, 429/503) habla del servicio, no
  del email.
- **El token demuestra propiedad**: el reseteo no pide la contraseña
  anterior porque el enlace solo llega al dueño del correo. Un token
  válido equivale a probar la cuenta.
- **Revocación global**: al resetear caen todas las sesiones
  (`scope=global`, best-effort: si falla, queda en el log y el
  reseteo sigue valiendo, porque la contraseña vieja ya no entra).
- **`redirectTo` lo valida Supabase** contra su allowlist, no este
  backend: un `redirectTo` malicioso se rechaza en el proveedor.
- **El token caduca** (~1 h) y es de un solo uso lógico: tras el
  reseteo sus sesiones caen. No lo guardes en ningún sitio.
- **Política compartida** (`passwordSchema` en `auth.model.ts`):
  registro y reseteo exigen lo mismo; el login no la aplica para no
  bloquear contraseñas antiguas.

---

## 6. Tests

```sh
# Solo recuperación:
NODE_OPTIONS=--experimental-vm-modules npx jest src/auth/auth.routes.spec.ts -t "password"
# Auth + modelos:
NODE_OPTIONS=--experimental-vm-modules npx jest src/auth/ src/models/
```

Casos cubiertos en `auth.routes.spec.ts` (Supabase doblado, sin red;
la revocación de sesiones se verifica sobre el `fetch` espiado):

- recover: 200 con `{ sent: true }` y llamada a
  `resetPasswordForEmail(email, {})` · propagación de `redirectTo` ·
  200 ante error genérico del proveedor (documenta la no-enumeración) ·
  429 · 503 · 400 sin llamar al proveedor.
- reset: 200 con cambio sobre el usuario del token + `fetch` al
  `/logout?scope=global` con el Bearer · 200 aunque falle la
  revocación (best-effort) · 401 sin tocar la contraseña · 400 de
  validación sin llamar al proveedor · 503 si el cambio falla.

El e2e real (email de verdad) se hace a mano: §7.

---

## 7. Checklist de puesta en marcha

- [ ] Site URL + Redirect URLs (incluido el callback) en Supabase
      (§2.1) y plantilla del email revisada.
- [ ] `SUPABASE_SERVICE_ROLE_KEY` en el backend.
- [ ] Frontend: pantalla de petición (§4.1) y callback (§4.2).
- [ ] Prueba manual: pedir con un email registrado → 200 + email
      recibido; pedir con uno inexistente → 200 **sin email** (revisa
      el inbox y el log: nada debe distinguirlos).
- [ ] Prueba manual: completar el reseteo → 200, login con la nueva
      entra, login con la vieja no, y las sesiones anteriores caen
      (401 en `/me` con el token viejo).
- [ ] Prueba manual: enlace usado dos veces o caducado → 401 con
      mensaje de pedir otro.

---

## 8. Preguntas frecuentes

**¿Por qué el recover no dice si envió el email de verdad?**
Porque decirlo revelaría qué correos están registrados. El mensaje
genérico ("si está registrado…") es el estándar.

**¿Y si el usuario pide otro enlace antes de usar el primero?**
Cada enlace lleva su propio token; el último vale igual que los
anteriores hasta que caduquen. Al usar cualquiera, las sesiones caen.

**¿Puede cambiar la contraseña con la sesión iniciada (sin email)?**
No por este endpoint con otro campo: el reseteo exige el `token` del
enlace. Con sesión iniciada el cambio se haría igualmente pasando el
`access_token` de la sesión como `token` (prueba la cuenta igual),
pero el flujo documentado es el del email.

**¿Necesito SMTP propio?**
No. El email lo envía Supabase (límites del plan en su dashboard).

**¿Caducidad y refresco después del reseteo?**
Vale lo de [AUTH.md](AUTH.md) §16: entra de nuevo con la contraseña
nueva; el token de recuperación no es una sesión que guardar.
