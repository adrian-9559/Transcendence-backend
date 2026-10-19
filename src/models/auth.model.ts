import { z } from 'zod';

/**
 * Body de `POST /api/auth/login`. El email se normaliza (trim +
 * minúsculas) antes de validar el formato, porque el usuario escribe
 * "  Ada@Example.COM " y debe funcionar igual.
 *
 * La longitud mínima de la contraseña es laxa a propósito: la política
 * real (6+ caracteres) la aplica Supabase. Validarla aquí revelaría las
 * reglas del proveedor antes de tiempo.
 */
export const loginRequestSchema = z
	.object({
		email: z
			.string({ error: 'Email is required' })
			.trim()
			.toLowerCase()
			.pipe(z.email({ error: 'Email is not a valid email address' })),
		password: z
			.string({ error: 'Password is required' })
			.min(1, 'Password must not be empty')
			.max(200, 'Password is too long'),
	})
	.strict();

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
	/** El email o la contraseña no cuadran (o el email no existe). */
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
 * Body de `POST /api/auth/register`. Reutiliza las reglas del login
 * para el email, exige una contraseña con política propia (mínimo 6
 * caracteres con minúscula, mayúscula y número) y añade el nombre
 * visible, que se guarda en `user_metadata` de Supabase Auth.
 *
 * La política se valida aquí y no solo en Supabase para dar mensajes
 * por regla incumplida en vez de un único "débil" genérico. En el login
 * no se aplica: una contraseña antigua debe seguir entrando.
 */
export const registerRequestSchema = z
	.object({
		email: z
			.string({ error: 'Email is required' })
			.trim()
			.toLowerCase()
			.pipe(z.email({ error: 'Email is not a valid email address' })),
		password: z
			.string({ error: 'Password is required' })
			.min(6, 'Password must be at least 6 characters long')
			.max(200, 'Password is too long')
			.regex(/[a-z]/, 'Password must contain at least one lowercase letter')
			.regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
			.regex(/[0-9]/, 'Password must contain at least one number'),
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
