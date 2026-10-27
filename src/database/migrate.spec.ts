import { sql } from 'drizzle-orm';
import {
	cpSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { logger } from '../common/logger';
import { createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { migrateSchema, migrationsFolder } from './migrate';

const OLD_ENV = process.env;

/**
 * Carpeta de migraciones de mentira con una migración nueva (las reales
 * ya aplicadas + una extra). Sirve para probar el caso "hay
 * migraciones pendientes" sin tocar la carpeta real.
 */
function fakeMigrationsFolder(): string {
	const real = migrationsFolder();
	const fake = `${real}-fake`;
	rmSync(fake, { recursive: true, force: true });
	mkdirSync(`${fake}/meta`, { recursive: true });
	// Todas las migraciones reales: el journal las referencia y el
	// migrador exige el fichero de cada entrada.
	for (const entry of readdirSync(real)) {
		if (entry.endsWith('.sql')) cpSync(`${real}/${entry}`, `${fake}/${entry}`);
	}

	const journal = JSON.parse(
		readFileSync(`${real}/meta/_journal.json`, 'utf-8'),
	) as {
		version: string;
		dialect: string;
		entries: { idx: number; version: string; when: number; tag: string }[];
	};
	const nextIdx = journal.entries.length;
	journal.entries.push({
		idx: nextIdx,
		version: '7',
		when: Date.now(),
		tag: `000${nextIdx}_probe`,
	});
	writeFileSync(`${fake}/meta/_journal.json`, JSON.stringify(journal, null, 2));
	writeFileSync(
		`${fake}/000${nextIdx}_probe.sql`,
		'create table if not exists _probe (id int);',
	);
	return fake;
}

describe('migrateSchema', () => {
	let testDb: TestDatabase;

	beforeAll(async () => {
		testDb = await createTestDatabase();
	});

	afterAll(async () => {
		await testDb.close();
	});

	beforeEach(() => {
		process.env = { ...OLD_ENV, DB_SYNC: 'false' };
		jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
		jest.spyOn(logger, 'log').mockImplementation(() => undefined);
	});

	afterEach(() => {
		process.env = OLD_ENV;
		jest.restoreAllMocks();
	});

	it('no hace nada cuando no hay migraciones pendientes', async () => {
		const report = await migrateSchema(testDb.db, migrationsFolder());

		expect(report).toEqual({ applied: 0, pending: 0, synced: true });
	});

	it('cuenta las migraciones pendientes', async () => {
		const folder = fakeMigrationsFolder();
		try {
			const report = await migrateSchema(testDb.db, folder);

			expect(report.pending).toBe(1);
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});

	it('avisa sin aplicar cuando DB_SYNC=false', async () => {
		const folder = fakeMigrationsFolder();
		try {
			const report = await migrateSchema(testDb.db, folder);

			expect(report.applied).toBe(0);
			expect(report.pending).toBe(1);
			expect(report.synced).toBe(false);
			expect(logger.warn).toHaveBeenCalled();
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});

	it('aplica las migraciones pendientes con DB_SYNC=true', async () => {
		process.env.DB_SYNC = 'true';
		const folder = fakeMigrationsFolder();
		try {
			const report = await migrateSchema(testDb.db, folder);

			expect(report.applied).toBe(1);
			expect(report.pending).toBe(0);
			expect(report.synced).toBe(true);
			const rows = await testDb.sql<{ table_name: string }[]>`
				select table_name from information_schema.tables
				where table_schema = 'public' and table_name = '_probe'
			`;
			expect(rows).toHaveLength(1);
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});

	it('la tabla de migraciones registra lo aplicado', async () => {
		const rows = await testDb.db.execute<{ count: number }>(sql`
			select count(*)::int as count from drizzle.__drizzle_migrations
		`);

		expect(rows[0].count).toBeGreaterThan(0);
	});
});
