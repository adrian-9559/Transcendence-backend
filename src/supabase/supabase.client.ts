import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { validateEnv } from '../config/env.validation';

let cached: SupabaseClient | null = null;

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
