import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import path from 'node:path';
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
 * Carpeta con las migraciones. Se resuelve desde el directorio de
 * trabajo: en local y en Render es la raíz del repositorio, donde
 * `drizzle/` está versionado.
 */
export function migrationsFolder(): string {
	return path.resolve(process.cwd(), 'drizzle');
}

/**
 * Aplica las migraciones pendientes al arrancar.
 *
 * - Sin migraciones pendientes: no hace nada.
 * - Con migraciones pendientes y `DB_SYNC=false` (por defecto): las
 *   cuenta y avisa, pero no toca la base de datos. Es el modo de
 *   producción: el DDL se aplica desde el pipeline, no desde el
 *   arranque.
 * - Con `DB_SYNC=true`: las aplica.
 *
 * El estado se guarda en la tabla `drizzle.__drizzle_migrations`, así
 * que el arranque es idempotente: aplicada una vez, no se repite.
 */
export async function migrateSchema(
	db: PostgresJsDatabase<typeof schema> = getDb(),
	folder: string = migrationsFolder(),
): Promise<MigrationReport> {
	const env = validateEnv();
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
 * Cuántas migraciones se han aplicado ya. Si la tabla de estado no
 * existe todavía (base de datos recién creada), no se ha aplicado
 * ninguna.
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
