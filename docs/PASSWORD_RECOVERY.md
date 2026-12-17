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
clic en el enlace  →  Supabase verifica y redirige a /reset-password
                      con la sesión en el fragmento
/reset-password →  lee #access_token  →  formulario de contraseña nueva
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
   - **Site URL**: la página de callback del frontend, **con el path**
     (p. ej. `https://tu-frontend.example.com/reset-password`; en local,
     `http://localhost:5500/reset-password`). Es el destino de los enlaces
     que salen **sin** `redirectTo`: los que pide el backend en
     producción llevan el suyo (§2.2), pero los del dashboard de
     Supabase y cualquier fallback usan este. Si dejas la Site URL en
     la raíz, el correo cae en `/#access_token=…` y la página de
     callback nunca se entera del token.
   - **Redirect URLs**: añade la página de callback del frontend
     (p. ej. `http://localhost:5500/reset-password`,
     `https://tu-frontend.example.com/reset-password`). Supabase rechaza
     cualquier `redirectTo` fuera de esta lista: es lo que impide
     usar el email para redirigir a sitios maliciosos. **Los dos**
     (local y producción) deben estar: en local se manda el de
     localhost y en producción el del dominio. Si falta el de
     producción, Supabase rechaza el enlace del backend y **el email
     no se envía** (el 200 del endpoint lo tapa).
2. **Authentication → Email Templates → Reset Password**: hay una
   plantilla lista para pegar en
   [`supabase/email-templates/reset-password.html`](../supabase/email-templates/reset-password.html)
   con el aspecto de la web (fondo `#000`, línea `#23282b`, neón
   `#f2feff`, tipografías Silkscreen y Rajdhani, botón de contraste
   máximo y aviso de seguridad). Asunto:
   `Recuperar contraseña · LUNAR LANDER`.

   **No cambies la variable del enlace**: es la que verifica el token
   y redirige al destino con la sesión en el fragmento
   (`#access_token=…&type=recovery`). Tampoco imprimas `SiteURL` en el
   cuerpo (en desarrollo apunta a localhost). Si el editor sale gris,
   el plan gratuito exige configurar un SMTP propio antes de dejar
   personalizar las plantillas.
3. (Opcional) **Authentication → Rate Limits**: ajusta el límite de
   envío de emails si esperas picos (en el plan gratuito hay tope
   diario de SMTP).

### 2.2. En el backend

**`FRONTEND_URL`** (opcional): origen de la web, p. ej.
`https://tu-frontend.example.com`. **Manda siempre**, en cualquier
modo: es la señal explícita de "esta es la web", así que el enlace
sale bien aunque el entorno no tenga `NODE_ENV=production`. Sin ella,
solo en producción se usa el primer origen de `CORS_ORIGIN` **salvo
que sea local** (`localhost`, `127.0.0.1`, `[::1]`): en ese caso se
ignora, no se manda `redirectTo` —Supabase cae en su Site URL— y el
log deja un error, porque una Site URL de desarrollo tampoco sirve.
En desarrollo, sin la variable, manda lo que pida el frontend.

En Render hay que declararla en el entorno **y redesplegar**: los
cambios de variables se aplican en el siguiente despliegue (Render
autodespliega con cada push a `main`, o desde *Manual Deploy*).
También está en `render.yaml` con `sync: false`, para que el blueprint
la documente sin fijar el valor.

En desarrollo `FRONTEND_URL` no se usa: manda lo que pida el frontend
o, si no pide nada, la Site URL (localhost).

El SMTP lo pone Supabase, no esta API. Recomendada
`SUPABASE_SERVICE_ROLE_KEY` (como siempre): sin ella el reseteo
responde 500, igual que el borrado de cuenta.

### 2.3. En el frontend

Dos páginas (pueden ser dos estados de la misma vista):

- **"He olvidado mi contraseña"**: un campo de email → §4.1.
- **`/reset-password` + contraseña nueva**: lee el fragmento del enlace y pide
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
| `redirectTo` | Opcional. URL completa del callback; debe estar en las Redirect URLs de Supabase (§2.1). **En producción el origen lo sustituye el backend**: solo manda el path (§3.1.1) |

#### 3.1.1. ¿A dónde apunta el enlace?

Lo decide el servidor, no el cliente:

| Modo             | `redirectTo` recibido        | Destino que manda Supabase                                  |
| ---------------- | ---------------------------- | ----------------------------------------------------------- |
| Producción       | ninguno                      | `<FRONTEND_URL>/reset-password` (o el primer `CORS_ORIGIN`)        |
| Producción       | `http://localhost:5500/reset` | `https://tu-frontend.example.com/reset` (mismo path)         |
| Producción       | sin origen configurado **o con origen local** | nada: vale la Site URL + error en el log       |
| Desarrollo       | ninguno                      | nada: vale la Site URL (localhost en dev)                    |
| Desarrollo       | `http://localhost:5500/reset-password` | tal cual, localhost incluido                             |

Es decir: **en producción el enlace jamás sale hacia localhost**, sea
cual sea lo que mande el frontend o lo que haya en el entorno: si el
único origen disponible es una dirección local (`localhost`,
`127.0.0.1`, `[::1]`), se ignora y se usa la Site URL, dejándolo
escrito en el log. El path que pida el frontend se conserva. Un
`redirectTo` que no sea `http(s)` se ignora y se usa el callback por
defecto. En desarrollo se respeta lo que pida el cliente (por eso
funciona con `next dev -p 5500`).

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

Al cambiarla, Supabase envía además el aviso de **contraseña
cambiada**. Su plantilla (asunto `Contraseña actualizada · LUNAR LANDER`)
está en
[`supabase/email-templates/password-changed.html`](../supabase/email-templates/password-changed.html);
como esa plantilla no admite enlace de acción, su botón apunta a la
web escrito a mano. Reglas comunes de las dos plantillas y cómo
pegarlas, en [`supabase/email-templates/README.md`](../supabase/email-templates/README.md).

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
			redirectTo: 'https://tu-frontend.example.com/reset-password',
		}),
	});
	// 200 siempre: mismo mensaje exista o no la cuenta.
	return 'Si ese correo está registrado, te hemos enviado el enlace';
}
```

⚠️ No cambies el mensaje según el caso: un "este correo no existe"
aquí anularía toda la protección (§3.3).

### 4.2. `/reset-password` + contraseña nueva

El enlace del email, tras pasar por Supabase, aterriza en tu
`redirectTo` con la sesión en el **fragmento**:

```
https://tu-frontend.example.com/reset-password#access_token=eyJ…&refresh_token=v1-…&type=recovery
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
- **`redirectTo` tiene dos barreras**: en producción el backend fija
  el origen al de la web (`FRONTEND_URL`, o el primer `CORS_ORIGIN`)
  y solo conserva el path que pida el cliente, así que ni un
  localhost ni un dominio ajeno acaban en el correo; después
  Supabase valida ese resultado contra su allowlist (§2.1). Un
  `redirectTo` sin esquema `http(s)` se ignora y se usa el callback
  por defecto.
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
- destino del enlace (§3.1.1): en producción apunta a
  `<FRONTEND_URL>/reset-password` sin `redirectTo` · cambia el origen de un
  `localhost` del frontend y conserva el path · usa el primer
  `CORS_ORIGIN` si falta `FRONTEND_URL` · no manda nada si no hay
  origen configurado · ignora un `redirectTo` sin `http(s)` · en
  desarrollo se respeta el `localhost` del frontend.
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
- [ ] `FRONTEND_URL` en Render con el origen del frontend (si no,
      que `CORS_ORIGIN` lo lleve): es lo que impide que el enlace del
      correo apunte a localhost en producción (§3.1.1).
- [ ] Frontend: pantalla de petición (§4.1) y callback (§4.2).
- [ ] Prueba manual: pedir con un email registrado → 200 + email
      recibido; pedir con uno inexistente → 200 **sin email** (revisa
      el inbox y el log: nada debe distinguirlos).
- [ ] Prueba manual: completar el reseteo → 200, login con la nueva
      entra, login con la vieja no, y las sesiones anteriores caen
      (401 en `/me` con el token viejo).
- [ ] Prueba manual: enlace usado dos veces o caducado → 401 con
      mensaje de pedir otro.
- [ ] Prueba manual **en producción**: pedir el enlace y comprobar
      que la URL del correo empieza por el dominio de la web (nunca
      `http://localhost:…`) y que al abrirla cae en el callback con el
      token.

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

**¿Por qué el enlace del correo me llevaba a localhost?**
Porque el backend no mandaba `redirectTo` (o el frontend mandaba uno
de desarrollo) y Supabase caía en su **Site URL**, que suele estar
puesta a `http://localhost:5500`. Ahora el origen lo fija el servidor
en producción (`FRONTEND_URL`, o el primer `CORS_ORIGIN`): el correo
ya no puede salir hacia localhost y el path que pida el frontend se
conserva (§3.1.1). En desarrollo localhost sigue siendo el destino
correcto.

**¿Y si el frontend pide otra ruta que no sea `/reset-password`?**
Se respeta: solo se sustituye el origen. Quien pida
`https://web.example.com/reset-password` acaba ahí (y esa ruta debe
estar también en las Redirect URLs de Supabase, §2.1).

**¿Necesito SMTP propio?**
No. El email lo envía Supabase (límites del plan en su dashboard).

**¿Caducidad y refresco después del reseteo?**
Vale lo de [AUTH.md](AUTH.md) §16: entra de nuevo con la contraseña
nueva; el token de recuperación no es una sesión que guardar.
