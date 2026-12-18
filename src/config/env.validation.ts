import { z } from 'zod';

const envSchema = z.object({
	SUPABASE_URL: z.string().url('SUPABASE_URL must be a valid URL'),
	SUPABASE_ANON_KEY: z.string().min(1, 'SUPABASE_ANON_KEY is required'),
	SUPABASE_SERVICE_ROLE_KEY: z
		.string()
		.min(1, 'SUPABASE_SERVICE_ROLE_KEY must not be empty')
		.optional(),
	// Obligatoria: es la conexión directa a Postgres que usa Drizzle.
	// Sin ella el backend no puede leer ni escribir nada.
	SUPABASE_DB_URL: z
		.string()
		.min(1, 'SUPABASE_DB_URL is required')
		.startsWith('postgresql://', 'SUPABASE_DB_URL must be a postgresql:// URL'),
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
	// URL de la web en producción: el origen al que apuntan los enlaces
	// que manda Supabase (recuperación de contraseña). Si falta, se usa
	// el primer origen de CORS_ORIGIN. En desarrollo no se usa: mandan
	// localhost (ver `recoveryRedirectTo`).
	FRONTEND_URL: z
		.union([
			z.literal(''),
			z.url({ message: 'FRONTEND_URL must be a valid URL' }),
		])
		.optional()
		.default('')
		.transform((v) => v.replace(/\/+$/, '')),
	// Google OAuth en modo redirect (sin popup): el `code` que devuelve
	// Google se canjea aquí mismo en
	// https://oauth2.googleapis.com/token, lo que exige el client
	// secret del mismo cliente OAuth que usa el frontend
	// (`NEXT_PUBLIC_GOOGLE_CLIENT_ID` allí = `GOOGLE_CLIENT_ID` aquí).
	// Opcionales a propósito: sin ellas el endpoint de canje responde
	// 503 «not configured» y el resto de la API ni se entera. El secret
	// vive SOLO en el servidor; jamás en el bundle del navegador.
	GOOGLE_CLIENT_ID: z.string().trim().optional().default(''),
	GOOGLE_CLIENT_SECRET: z.string().optional().default(''),
});

export type Env = z.infer<typeof envSchema>;

/**
 * EN: Validates process environment and returns typed config.
 * ES: Valida las variables de entorno y devuelve la configuración tipada.
 * @param source EN: Raw environment variables / ES: variables de entorno sin validar.
 * @returns EN: Validated environment config / ES: configuración de entorno validada.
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
