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
 * Respuesta 200 de un login correcto: usuario público + sesión.
 */
export interface LoginResponse {
	user: import('./user.model').User;
	session: import('./session.model').Session;
}

/**
 * Body de `POST /api/auth/register`. Reutiliza las reglas del login
 * para email y contraseña, y añade el nombre visible, que se guarda en
 * `user_metadata` de Supabase Auth.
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
			.min(1, 'Password must not be empty')
			.max(200, 'Password is too long'),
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
