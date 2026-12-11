import { closeDb } from '../database/client';
import type { TestDatabase } from './pglite';

/**
 * EN: Points the real data layer at the test database.
 * ES: Apunta la capa de datos real a la base de datos de pruebas.
 * @param testDb EN: Test database started with createTestDatabase. / ES: Base de pruebas arrancada con createTestDatabase.
 * @returns EN: Nothing. / ES: Nada.
 */
export function useTestDatabase(testDb: TestDatabase): void {
	process.env.SUPABASE_DB_URL = testDb.url;
	process.env.SUPABASE_URL =
		process.env.SUPABASE_URL ?? 'https://test.supabase.co';
	process.env.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY ?? 'test-key';
}

/**
 * EN: Closes the pool opened against the test database.
 * ES: Cierra el pool abierto contra la base de datos de pruebas.
 * @returns EN: Nothing. / ES: Nada.
 */
export async function closeTestDatabase(): Promise<void> {
	await closeDb();
}
