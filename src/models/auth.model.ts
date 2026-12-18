import { z } from 'zod';

/**
 * Body de `POST /api/auth/login`. Acepta email **o** nombre de usuario
 * (exactamente uno) más la contraseña: `{ email, password }` sigue
 * valiendo igual que antes y `{ username, password }` entra por la
 * misma puerta. El email se normaliza (trim + minúsculas) antes de
 * validar el formato, porque el usuario escribe "  Ada@Example.COM "
 * y debe funcionar igual.
 *
 * La longitud mínima de la contraseña es laxa a propósito: la política
 * real (6+ caracteres) la aplica Supabase. Validarla aquí revelaría las
 * reglas del proveedor antes de tiempo.
 */
export const usernameSchema = z
	.string({ error: 'Username is required' })
	.trim()
	.min(1, 'Username must not be empty')
	.max(50, 'Username is too long (max 50 characters)');

export const loginRequestSchema = z
	.object({
		email: z
			.string({ error: 'Email is required' })
			.trim()
			.toLowerCase()
			.pipe(z.email({ error: 'Email is not a valid email address' }))
			.optional(),
		username: usernameSchema.optional(),
		password: z
			.string({ error: 'Password is required' })
			.min(1, 'Password must not be empty')
			.max(200, 'Password is too long'),
	})
	.strict()
	.refine(
		/**
		 * EN: Requires exactly one identifier: email or username.
		 * ES: Exige exactamente un identificador: email o nombre de usuario.
		 * @param v EN: Candidate body. / ES: Cuerpo candidato.
		 * @returns EN: True when only one identifier is present. / ES: Verdadero cuando solo hay un identificador.
		 */
		(v) => (v.email === undefined) !== (v.username === undefined),
		{
			message: 'Provide either email or username',
		},
	);

export type LoginRequest = z.infer<typeof loginRequestSchema>;

/**
 * Códigos de error propios del login. Son la parte del contrato que el
 * frontend consume para decidir qué mensaje mostrar: el `message` puede
 * cambiar sin romper nada, el `code` no.
 *
 * Los genéricos de la API (`BAD_REQUEST`, `TOO_MANY_REQUESTS`,
 * `SERVICE_UNAVAILABLE`, `INTERNAL_ERROR`) también puede devolverlos
 * un login; son los de la tabla de API.md §2.
 */
export const loginErrorCodes = [
	/** El identificador o la contraseña no cuadran (o no existe la cuenta). */
	'INVALID_CREDENTIALS',
	/** La cuenta existe pero el email aún no está confirmado. */
	'EMAIL_NOT_CONFIRMED',
	/** La cuenta está deshabilitada por un administrador. */
	'ACCOUNT_DISABLED',
] as const;

export type LoginErrorCode = (typeof loginErrorCodes)[number];

/**
 * Respuesta 200 de un login correcto: usuario público + sesión.
 */
export interface LoginResponse {
	user: import('./user.model').User;
	session: import('./session.model').Session;
}

/**
 * Política de contraseña compartida por el registro y el reseteo:
 * mínimo 6 caracteres con minúscula, mayúscula y número.
 *
 * Se valida aquí y no solo en Supabase para dar mensajes por regla
 * incumplida en vez de un único "débil" genérico. En el login no se
 * aplica: una contraseña antigua debe seguir entrando.
 */
export const passwordSchema = z
	.string({ error: 'Password is required' })
	.min(6, 'Password must be at least 6 characters long')
	.max(200, 'Password is too long')
	.regex(/[a-z]/, 'Password must contain at least one lowercase letter')
	.regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
	.regex(/[0-9]/, 'Password must contain at least one number');

/**
 * Body de `POST /api/auth/register`. Reutiliza las reglas del login
 * para el email, exige la contraseña con política propia (ver
 * `passwordSchema`) y añade el nombre visible, que se guarda en
 * `user_metadata` de Supabase Auth.
 */
export const registerRequestSchema = z
	.object({
		email: z
			.string({ error: 'Email is required' })
			.trim()
			.toLowerCase()
			.pipe(z.email({ error: 'Email is not a valid email address' })),
		password: passwordSchema,
		name: z
			.string({ error: 'Name is required' })
			.trim()
			.min(1, 'Name must not be empty')
			.max(50, 'Name is too long (max 50 characters)'),
	})
	.strict();

export type RegisterRequest = z.infer<typeof registerRequestSchema>;

/**
 * Respuesta 201 de un registro correcto. Si el proyecto exige confirmar
 * el email, Supabase no devuelve sesión: `session` es null y
 * `emailConfirmationRequired` lo indica para que el cliente muestre el
 * aviso en lugar de dar la sesión por hecha.
 */
export interface RegisterResponse {
	user: import('./user.model').User;
	session: import('./session.model').Session | null;
	emailConfirmationRequired: boolean;
}

export const logoutScopes = ['global', 'local'] as const;
export type LogoutScope = (typeof logoutScopes)[number];

/**
 * Body de `POST /api/auth/google`. El frontend obtiene el `idToken`
 * de Google (Google Identity Services, botón "Sign in with Google") y
 * lo envía aquí; el backend lo canjea en Supabase con
 * `signInWithIdToken({ provider: 'google' })` y devuelve `{ user,
 * session }` con la misma forma que el login.
 *
 * `name` es opcional y solo se usa en la primera entrada (cuando aún
 * no hay fila en `profiles`): si se omite se usa el nombre que traiga
 * Google (`full_name` / `name`) o el prefijo del email como último
 * recurso. En entradas posteriores se ignora: el nombre lo manda el
 * perfil (`PATCH /api/auth/profile`).
 */
export const googleLoginRequestSchema = z
	.object({
		idToken: z
			.string({ error: 'idToken is required' })
			.trim()
			.min(1, 'idToken must not be empty')
			.max(8000, 'idToken is too long'),
		name: z
			.string({ error: 'Name must be a string' })
			.trim()
			.min(1, 'Name must not be empty')
			.max(50, 'Name is too long (max 50 characters)')
			.optional(),
	})
	.strict();

export type GoogleLoginRequest = z.infer<typeof googleLoginRequestSchema>;

/**
 * Respuesta 200 de `POST /api/auth/google`: idéntica a la del login
 * (usuario público + sesión). Sin `emailConfirmationRequired`:
 * Google ya verificó el email.
 */
export interface GoogleLoginResponse {
	user: import('./user.model').User;
	session: import('./session.model').Session;
}

/**
 * Body de `POST /api/auth/google/exchange` (flujo redirect, sin popup).
 *
 * El frontend redirige a Google con
 * `redirect_uri = <web>/api/auth/google/callback`; Google vuelve allí
 * con un `code` de un solo uso y el frontend lo reenvía aquí junto al
 * `redirect_uri` EXACTO usado, porque Google exige que coincidan al
 * canjear. El backend cambia el `code` por un `idToken` (con el client
 * secret, que solo vive en el servidor) y sigue el mismo camino que
 * `POST /api/auth/google`: `signInWithIdToken` + fusión de cuentas.
 */
export const googleCodeExchangeRequestSchema = z
	.object({
		code: z
			.string({ error: 'code is required' })
			.trim()
			.min(1, 'code must not be empty')
			.max(4096, 'code is too long'),
		redirectUri: z
			.string({ error: 'redirectUri is required' })
			.trim()
			.min(1, 'redirectUri must not be empty')
			.max(2048, 'redirectUri is too long')
			.pipe(z.url({ error: 'redirectUri must be a valid URL' })),
	})
	.strict();

export type GoogleCodeExchangeRequest = z.infer<
	typeof googleCodeExchangeRequestSchema
>;

/** Respuesta 200 de `GET /api/auth/google/url`: URL de consentimiento. */
export interface GoogleOAuthUrlResponse {
	url: string;
}

/**
 * Body de `POST /api/auth/password/recover`. Pide el email de
 * recuperación: Supabase envía el enlace con el token. `redirectTo`
 * (opcional) es la página de callback del frontend que recibe el
 * token; debe estar en la lista de Redirect URLs de Supabase
 * (Dashboard → Authentication → URL Configuration), que es quien la
 * valida. Sin ella se usa la Site URL del proyecto.
 *
 * La respuesta es siempre 200 aunque el email no exista: revelar qué
 * correos están registrados permitiría enumerar cuentas.
 */
export const passwordRecoverRequestSchema = z
	.object({
		email: z
			.string({ error: 'Email is required' })
			.trim()
			.toLowerCase()
			.pipe(z.email({ error: 'Email is not a valid email address' })),
		redirectTo: z
			.string({ error: 'redirectTo must be a string' })
			.trim()
			.url('redirectTo must be a valid URL')
			.max(500, 'redirectTo is too long')
			.optional(),
	})
	.strict();

export type PasswordRecoverRequest = z.infer<
	typeof passwordRecoverRequestSchema
>;

/** Respuesta 200 de `POST /api/auth/password/recover` (siempre). */
export interface PasswordRecoverResponse {
	sent: true;
}

/**
 * Body de `POST /api/auth/lookup`: lo que la persona escribió en el
 * primer campo del login (correo o nombre de usuario).
 *
 * Responde si hay una cuenta con ese correo o nombre, para que el login
 * pida la contraseña o abra el alta. Eso deja saber qué correos están
 * registrados, igual que ya lo hacía el alta con su 409 «This email is
 * already registered»; por eso la ruta va con límite de peticiones.
 */
export const accountLookupRequestSchema = z
	.object({
		identifier: z
			.string({ error: 'Identifier is required' })
			.trim()
			.toLowerCase()
			.min(1, 'Identifier must not be empty')
			.max(254, 'Identifier is too long'),
	})
	.strict();

export type AccountLookupRequest = z.infer<typeof accountLookupRequestSchema>;

/** Respuesta 200 de `POST /api/auth/lookup`. */
export interface AccountLookupResponse {
	exists: boolean;
}

/**
 * Body de `POST /api/auth/password/reset`. `token` es el
 * `access_token` del fragmento del enlace de recuperación
 * (`#access_token=…&type=recovery`); `newPassword` sigue la misma
 * política que el registro (ver `passwordSchema`).
 *
 * El token demuestra la propiedad del correo, así que no hace falta la
 * contraseña anterior. Al resetear se revocan además todas las demás
 * sesiones del usuario (el atacante que tuviera una pierde el acceso).
 */
export const passwordResetRequestSchema = z
	.object({
		token: z
			.string({ error: 'Token is required' })
			.trim()
			.min(1, 'Token must not be empty')
			.max(8000, 'Token is too long'),
		newPassword: passwordSchema,
	})
	.strict();

export type PasswordResetRequest = z.infer<typeof passwordResetRequestSchema>;

/** Respuesta 200 de `POST /api/auth/password/reset`. */
export interface PasswordResetResponse {
	reset: true;
}

/**
 * Body de `POST /api/auth/logout`. Todo opcional: sin body se cierra la
 * sesión actual. Con `scope: "global"` se revocan además todas las demás
 * sesiones del usuario (todos los dispositivos).
 */
export const logoutRequestSchema = z
	.object({
		scope: z.enum(logoutScopes).optional().default('local'),
	})
	.strict();

export type LogoutRequest = z.infer<typeof logoutRequestSchema>;

/** Respuesta 200 de un logout correcto. */
export interface LogoutResponse {
	loggedOut: true;
	scope: LogoutScope;
}

/**
 * Respuesta 200 de `DELETE /api/auth/account`. No lleva body de entrada:
 * el usuario se identifica por su propio token.
 */
export interface DeleteAccountResponse {
	deleted: true;
	userId: string;
}

/**
 * Body de `PATCH /api/auth/profile`. Todo opcional pero al menos un
 * campo: nombre visible (1–50) y/o correo (se normaliza a minúsculas).
 * El backend valida, comprueba duplicados y delega el cambio de email
 * en el proveedor, con su política de confirmación.
 */
export const updateProfileSchema = z
	.object({
		name: z
			.string({ error: 'Name must be a string' })
			.trim()
			.min(1, 'Name must not be empty')
			.max(50, 'Name is too long (max 50 characters)')
			.optional(),
		email: z
			.string({ error: 'Email must be a string' })
			.trim()
			.toLowerCase()
			.pipe(z.email({ error: 'Email is not a valid email address' }))
			.optional(),
	})
	.strict()
	.refine(
		/**
		 * EN: Requires at least one profile field in the body.
		 * ES: Exige al menos un campo de perfil en el cuerpo.
		 * @param v EN: Candidate body. / ES: Cuerpo candidato.
		 * @returns EN: True when name or email is present. / ES: Verdadero cuando hay nombre o email.
		 */
		(v) => v.name !== undefined || v.email !== undefined,
		{
			message: 'At least one field must be provided',
		},
	);

export type UpdateProfileRequest = z.infer<typeof updateProfileSchema>;

/**
 * Respuesta 200 de `PATCH /api/auth/profile`: el usuario final y si el
 * correo nuevo quedó pendiente de confirmación (el proveedor no lo
 * aplica hasta que se confirma: el `user` trae entonces el anterior).
 */
export interface UpdateProfileResponse {
	user: import('./user.model').User;
	emailConfirmationRequired: boolean;
}
