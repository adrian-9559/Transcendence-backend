import { z } from 'zod';
import { avatarSchema, themeSchema } from './settings.model';

/**
 * Modelo de usuario. Es la forma *pública* del usuario: lo que la API
 * devuelve al cliente. Nunca incluye metadata de Supabase Auth
 * (`raw_app_meta_data`, `factors`, ...), que es dato sensible del
 * proveedor y no debe salir del servidor.
 *
 * `z.infer` y la interfaz están atados de forma que si cambia el modelo
 * cambian los dos a la vez.
 */
export const userSchema = z.object({
	id: z.string().uuid(),
	// Cadena vacía para usuarios de teléfono, que en Supabase no tienen
	// email. Se acepta para no romper esos registros al mapear.
	email: z.union([z.email(), z.literal('')]),
	// Nombre visible. Vive en user_metadata de Supabase Auth y lo fija
	// el registro; null si la cuenta no tiene (cuentas anteriores).
	name: z.string().nullable(),
	// Ajustes (ver settings.model.ts). Null en cuentas anteriores a los
	// ajustes: el frontend cae a sus valores locales.
	theme: themeSchema.nullable(),
	avatar: avatarSchema.nullable(),
	// Nivel del piloto. Entero >= 1; siempre presente: las cuentas sin
	// fila en `profiles` leen 1 por defecto.
	level: z.number().int().min(1),
	// URL pública de la foto (`null` si usa avatar generado). Se valida
	// como cadena y no como URL para que un valor editado a mano nunca
	// rompa la respuesta con un 500.
	avatarUrl: z.string().nullable(),
	createdAt: z.iso.datetime(),
	lastSignInAt: z.iso.datetime().nullable(),
});

export type User = z.infer<typeof userSchema>;

/**
 * Perfil público de un piloto (`GET /api/users/:id`): lo mismo que
 * `User` sin correo ni fechas de sesión, que son datos privados.
 */
export const publicUserSchema = z.object({
	id: z.string().uuid(),
	name: z.string().nullable(),
	theme: themeSchema.nullable(),
	avatar: avatarSchema.nullable(),
	level: z.number().int().min(1),
	avatarUrl: z.string().nullable(),
	createdAt: z.iso.datetime(),
});

export type PublicUser = z.infer<typeof publicUserSchema>;

/** Parámetro `:id` de las rutas con un piloto objetivo. */
export const userIdParamSchema = z.object({
	id: z.string().uuid('id must be a valid UUID'),
});

/**
 * Query de `GET /api/users`: búsqueda de texto sobre nombre y email,
 * con tope de resultados. Mínimo 2 caracteres: con uno sería un
 * volcado de tabla, no una búsqueda.
 */
export const userSearchQuerySchema = z.object({
	search: z
		.string()
		.trim()
		.min(2, 'Search text must be at least 2 characters long')
		.max(40, 'Search text must be at most 40 characters long'),
	limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type UserSearchQuery = z.infer<typeof userSearchQuerySchema>;

export interface UserSearchResponse {
	users: User[];
}
