import { z } from 'zod';

const envSchema = z.object({
	SUPABASE_URL: z.string().url('SUPABASE_URL debe ser una URL válida'),
	SUPABASE_ANON_KEY: z.string().min(1, 'SUPABASE_ANON_KEY es obligatoria'),
	SUPABASE_DB_URL: z.string().min(1).startsWith('postgresql://').optional(),
	DB_SYNC: z
		.string()
		.optional()
		.default('false')
		.transform((v) => v.toLowerCase() === 'true'),
	PORT: z.coerce.number().int().positive().default(3000),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Valida las variables de entorno al arrancar. Falla rápido (fail-fast)
 * si falta la URL o la key de Supabase, en vez de petar en la primera query.
 */
export function validateEnv(source: NodeJS.ProcessEnv = process.env): Env {
	const parsed = envSchema.safeParse(source);
	if (!parsed.success) {
		const details = parsed.error.issues
			.map((i) => `${i.path.join('.')}: ${i.message}`)
			.join('; ');
		throw new Error(`Variables de entorno inválidas: ${details}`);
	}
	return parsed.data;
}
