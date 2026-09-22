import { Injectable } from '@nestjs/common';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { validateEnv } from '../config/env.validation';

/**
 * Cliente Supabase compartido (Postgres + Auth + Realtime vía API REST).
 * Usa la anon key: respeta RLS. La service_role (bypass RLS) solo entrará
 * cuando un caso lo exija, y jamás saldrá del servidor.
 */
@Injectable()
export class SupabaseService {
  readonly client: SupabaseClient;
  private readonly url: string;
  private readonly anonKey: string;

  constructor() {
    const env = validateEnv();
    this.url = env.SUPABASE_URL;
    this.anonKey = env.SUPABASE_ANON_KEY;
    this.client = createClient(this.url, this.anonKey);
  }

  /**
   * Comprueba que Supabase Auth responde con la anon key (200 aunque aún
   * no haya tablas ni usuarios). Sirve como health check de conectividad.
   * Nota: la raíz de PostgREST (/rest/v1/) exige service_role, por eso
   * se usa el endpoint de health de Auth, válido con anon key.
   */
  async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.url}/auth/v1/health`, {
        headers: { apikey: this.anonKey },
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
