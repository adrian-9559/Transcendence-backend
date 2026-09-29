import { z } from 'zod';

/**
 * Modelo de sesión: lo que devuelve Supabase Auth tras un login
 * exitoso, renombrado a camelCase para el contrato de la API.
 * El `refreshToken` nunca debe guardarse en el cliente sin cifrar.
 */
export const sessionSchema = z.object({
	accessToken: z.string().min(1),
	refreshToken: z.string().min(1),
	tokenType: z.string().min(1),
	expiresIn: z.number().int().nonnegative(),
	expiresAt: z.number().int().nonnegative(),
});

export type Session = z.infer<typeof sessionSchema>;
