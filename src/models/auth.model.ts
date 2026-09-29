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
