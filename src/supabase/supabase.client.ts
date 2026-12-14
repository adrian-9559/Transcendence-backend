import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import { validateEnv } from '../config/env.validation';

let cached: SupabaseClient | null = null;
let cachedAdmin: SupabaseClient | null = null;

/**
 * EN: Returns the shared Supabase client (anon key, RLS enforced).
 * ES: Devuelve el cliente Supabase compartido (anon key, respeta la RLS).
 * @returns EN: Cached client when present, otherwise a freshly built client. / ES: Cliente cacheado si existe; si no, uno recién construido.
 */
export function getSupabaseClient(): SupabaseClient {
	if (cached) return cached;
	const env = validateEnv();
	cached = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
	return cached;
}

/**
 * EN: Drops the cached clients so tests start clean.
 * ES: Descarta los clientes cacheados para que los tests empiecen limpios.
 * @returns EN: Nothing. / ES: Nada.
 */
export function resetSupabaseClient(): void {
	cached = null;
	cachedAdmin = null;
}

/**
 * EN: Returns the service_role admin client for server-only operations.
 * ES: Devuelve el cliente de administración con `service_role` para operaciones solo de servidor.
 * @returns EN: Cached admin client when present, otherwise a freshly built one. / ES: Cliente de administración cacheado si existe; si no, uno recién construido.
 */
export function getSupabaseAdminClient(): SupabaseClient {
	if (cachedAdmin) return cachedAdmin;
	const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = validateEnv();
	if (!SUPABASE_SERVICE_ROLE_KEY) {
		logger.error('Admin client requested without SUPABASE_SERVICE_ROLE_KEY');
		throw ApiError.internal('Service configuration error');
	}
	cachedAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
		auth: { persistSession: false, autoRefreshToken: false },
	});
	return cachedAdmin;
}

/**
 * EN: Checks that Supabase Auth answers with the anon key.
 * ES: Comprueba que Supabase Auth responde con la anon key.
 * @returns EN: True when Auth answers with 200, false on network failure or bad env. / ES: Verdadero cuando Auth responde 200; falso ante fallo de red o entorno no válido.
 */
export async function pingSupabase(): Promise<boolean> {
	try {
		const { SUPABASE_URL, SUPABASE_ANON_KEY } = validateEnv();
		const res = await fetch(`${SUPABASE_URL}/auth/v1/health`, {
			headers: { apikey: SUPABASE_ANON_KEY },
		});
		return res.ok;
	} catch {
		return false;
	}
}
