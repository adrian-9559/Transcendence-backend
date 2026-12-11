import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { getDb } from './client';
import { validateEnv } from '../config/env.validation';
import { logger } from '../common/logger';
import { schema } from './schema';

export interface MigrationReport {
	/** Migraciones aplicadas en este arranque. */
	applied: number;
	/** Migraciones que quedan sin aplicar. */
	pending: number;
	/** true si la base de datos está al día con el código. */
	synced: boolean;
}

/**
 * EN: Resolves the migrations folder from cwd or compiled output.
 * ES: Resuelve la carpeta de migraciones desde cwd o el compilado.
 * @returns EN: Absolute path to the drizzle folder / ES: ruta absoluta a la carpeta drizzle.
 */
export function migrationsFolder(): string {
	const fromCwd = path.resolve(process.cwd(), 'drizzle');
	if (existsSync(fromCwd)) return fromCwd;
	return path.resolve(__dirname, '..', '..', 'drizzle');
}

/**
 * EN: Applies pending migrations at startup according to DB_SYNC.
 * ES: Aplica las migraciones pendientes al arrancar según DB_SYNC.
 * @param db EN: Drizzle database client / ES: cliente Drizzle de base de datos.
 * @param folder EN: Migrations folder / ES: carpeta de migraciones.
 * @returns EN: Report with applied, pending and synced state / ES: informe con aplicadas, pendientes y estado synced.
 */
export async function migrateSchema(
	db: PostgresJsDatabase<typeof schema> = getDb(),
	folder: string = migrationsFolder(),
): Promise<MigrationReport> {
	const env = validateEnv();
	if (!existsSync(folder)) {
		throw new Error(
			`Migrations folder not found: ${folder}. The 'drizzle/' directory must be deployed with the app.`,
		);
	}
	const files = readMigrationFiles({ migrationsFolder: folder });
	const applied = await countApplied(db);
	const pending = Math.max(files.length - applied, 0);

	if (pending === 0) {
		return { applied: 0, pending: 0, synced: true };
	}

	if (!env.DB_SYNC) {
		logger.warn(
			`${pending} pending migration(s) (DB_SYNC=false): the schema is out of date`,
		);
		return { applied: 0, pending, synced: false };
	}

	await migrate(db, { migrationsFolder: folder });
	logger.log(`${pending} migration(s) applied`);
	return { applied: pending, pending: 0, synced: true };
}

/**
 * EN: Counts already applied migrations via the drizzle state table.
 * ES: Cuenta las migraciones ya aplicadas vía la tabla de estado de drizzle.
 * @param db EN: Drizzle database client / ES: cliente Drizzle de base de datos.
 * @returns EN: Number of applied migrations / ES: número de migraciones aplicadas.
 */
async function countApplied(db: ReturnType<typeof getDb>): Promise<number> {
	const exists = await db.execute<{ exists: boolean }>(sql`
		select to_regclass('drizzle.__drizzle_migrations') is not null as exists
	`);
	if (!exists[0]?.exists) return 0;

	const rows = await db.execute<{ count: number }>(sql`
		select count(*)::int as count from drizzle.__drizzle_migrations
	`);
	return rows[0]?.count ?? 0;
}
