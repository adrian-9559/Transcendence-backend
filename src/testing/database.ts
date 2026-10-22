import { closeDb } from '../database/client';
import type { TestDatabase } from './pglite';

/**
 * Apunta la **capa de datos real** a la base de test.
 *
 * No hace falta doblar el módulo `database/client`: basta con apuntar
 * `SUPABASE_DB_URL` a la URL de PGlite. El pool real, las
 * transacciones, el `set local role` y la RLS se ejecutan igual que en
 * producción, contra un Postgres de verdad pero en memoria. Es más
 * fiel que un doble y no obliga a reescribir el módulo en cada test.
 */
export function useTestDatabase(testDb: TestDatabase): void {
	process.env.SUPABASE_DB_URL = testDb.url;
	process.env.SUPABASE_URL =
		process.env.SUPABASE_URL ?? 'https://test.supabase.co';
	process.env.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY ?? 'test-key';
}

/** Cierra el pool abierto contra la base de test. */
export async function closeTestDatabase(): Promise<void> {
	await closeDb();
}
