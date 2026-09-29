import { z } from 'zod';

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
	createdAt: z.iso.datetime(),
	lastSignInAt: z.iso.datetime().nullable(),
});

export type User = z.infer<typeof userSchema>;
