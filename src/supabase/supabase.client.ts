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
 * Cliente con `service_role` (bypass RLS + Admin API). Solo para
 * operaciones que la anon key no puede hacer: borrado de cuenta,
 * búsqueda de usuarios y enriquecimiento de perfiles.
 * La key vive solo en el servidor y jamás sale en una respuesta.
 *
 * Es perezoso a propósito: la app arranca sin la key y solo falla la
 * ruta que la necesite, con un 500 genérico que no filtra nada. El
 * mensaje es deliberadamente neutro: no dice qué falta ni para qué,
 * para no orientar a nadie sobre la configuración interna.
 *
 * Ojo: este cliente ya **no** se usa para leer datos. Los datos van
 * por Drizzle (ver `src/database/client.ts`); aquí solo queda Auth.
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
