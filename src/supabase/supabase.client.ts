import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import { validateEnv } from '../config/env.validation';

let cached: SupabaseClient | null = null;
let cachedAdmin: SupabaseClient | null = null;

/**
 * Cliente Supabase compartido (Postgres + Auth + Realtime vía API REST).
 * Usa la anon key: respeta RLS. La service_role (bypass RLS) solo entrará
 * cuando un caso lo exija, y jamás saldrá del servidor.
 *
 * Se cachea porque crear un cliente por petición abriría una conexión
 * nueva en cada login. En tests, `resetSupabaseClient()` lo descarta.
 */
export function getSupabaseClient(): SupabaseClient {
	if (cached) return cached;
	const env = validateEnv();
	cached = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
	return cached;
}

export function resetSupabaseClient(): void {
	cached = null;
	cachedAdmin = null;
}

/**
 * Cliente con el token del usuario en la cabecera, para que Auth sepa
 * quién llama (p. ej. `updateUser` solo toca al dueño del token).
 * Sin caché a propósito: cada petición trae un token distinto y un
 * cliente cacheado filtraría sesiones entre usuarios.
 */
export function getUserScopedClient(accessToken: string): SupabaseClient {
	const { SUPABASE_URL, SUPABASE_ANON_KEY } = validateEnv();
	// createClient devuelve una instanciación más ancha que el alias
	// por defecto; el cast la estrecha sin cambiar nada en runtime.
	return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { headers: { Authorization: `Bearer ${accessToken}` } },
	}) as SupabaseClient;
}

/**
 * Cliente con service_role (bypass RLS + Admin API). Solo para
 * operaciones que la anon key no puede hacer: borrado de cuenta,
 * búsqueda de usuarios y enriquecimiento de perfiles.
 * La key vive solo en el servidor y jamás sale en una respuesta.
 *
 * Es perezoso a propósito: la app arranca sin la key y solo falla la
 * ruta que la necesite, con un 500 genérico que no filtra nada. El
 * mensaje es deliberadamente neutro: no dice qué falta ni para qué,
 * para no orientar a nadie sobre la configuración interna.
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
 * Comprueba que Supabase Auth responde con la anon key (200 aunque aún
 * no haya tablas ni usuarios). Nota: la raíz de PostgREST (/rest/v1/)
 * exige service_role, por eso se usa el endpoint de health de Auth.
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
