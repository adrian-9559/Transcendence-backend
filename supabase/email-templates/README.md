# Plantillas de correo de Supabase

HTML listo para pegar en el dashboard, con el mismo lenguaje visual que
la web (fondo `#000`, línea `#23282b`, neón `#f2feff`, tipografías
Silkscreen y Rajdhani). Ver tokens en
`frontend/src/app/globals.css`.

| Archivo | Pestaña en el dashboard | Asunto |
| --- | --- | --- |
| [`reset-password.html`](reset-password.html) | `Reset password` | `Recuperar contraseña · LUNAR LANDER` |
| [`password-changed.html`](password-changed.html) | `Password changed` | `Contraseña actualizada · LUNAR LANDER` |

## Cómo se aplican

1. **SMTP propio primero** (Authentication → SMTP Settings). Desde el
   **3 de junio de 2026**, los proyectos nuevos del plan gratuito que
   usan el SMTP por defecto de Supabase **no dejan editar plantillas**:
   el editor responde `entitlement_required` / `auth.email_templates`.
   Vale cualquier SMTP; sin dominio propio, Gmail con contraseña de
   aplicación (`smtp.gmail.com:587`) es lo más rápido. Al salir del
   SMTP por defecto se elimina además el límite de 2 correos/hora.
2. **Authentication → Email Templates** → pestaña → *Subject* →
   pegar el HTML → **Save**. Se aplica a los correos nuevos al
   instante.

```sh
pbcopy < supabase/email-templates/reset-password.html
pbcopy < supabase/email-templates/password-changed.html
```

## Reglas (romperlas rompe el flujo)

- **No tocar el enlace de reseteo** de `reset-password.html`: es la
  variable que verifica el token y redirige con la sesión en el
  fragmento. Sustituirla por `SiteURL` rompe la recuperación.
- **`password-changed.html` no tiene enlace de acción**: esa
  plantilla solo admite `Email`, `SiteURL` y `Data`. Por eso el botón
  apunta a la web **escrito a mano**; si cambia el dominio del
  frontend, hay que cambiarlo ahí (aparece dos veces: `href` y texto).
- **Nunca imprimir `SiteURL`** en un cuerpo: en este proyecto apunta a
  `http://localhost:3000` y dejaría el enlace del correo en local.
- **No usar llaves dobles fuera de las variables**: el motor de
  Supabase las interpreta aunque estén dentro de un comentario HTML y
  las deja vacías sin avisar.

## Cómo comprobarlo

- `reset-password.html` → pedir un enlace de recuperación.
- `password-changed.html` → cambiar la contraseña (o completar un
  reseteo) y mirar el segundo correo.
