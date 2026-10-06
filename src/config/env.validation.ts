import { z } from 'zod';

const envSchema = z.object({
	SUPABASE_URL: z.string().url('SUPABASE_URL must be a valid URL'),
	SUPABASE_ANON_KEY: z.string().min(1, 'SUPABASE_ANON_KEY is required'),
	SUPABASE_SERVICE_ROLE_KEY: z
		.string()
		.min(1, 'SUPABASE_SERVICE_ROLE_KEY must not be empty')
		.optional(),
	SUPABASE_DB_URL: z.string().min(1).startsWith('postgresql://').optional(),
	DB_SYNC: z
		.string()
		.optional()
		.default('false')
		.transform((v) => v.toLowerCase() === 'true'),
	PORT: z.coerce.number().int().positive().default(3000),
	CORS_ORIGIN: z
		.string()
		.optional()
		.default('')
		.transform((v) =>
			v
				.split(',')
				.map((origin) => origin.trim().replace(/\/+$/, ''))
				.filter(Boolean),
		),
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
		throw new Error(`Invalid environment variables: ${details}`);
	}
	return parsed.data;
}
