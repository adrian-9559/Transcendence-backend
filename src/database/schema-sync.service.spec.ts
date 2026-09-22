import { SchemaSyncService } from './schema-sync.service';
import { TABLES } from './table.registry';
import postgres from 'postgres';

jest.mock('postgres');

/**
 * Unit tests sin red: el módulo 'postgres' está mockeado y el registro
 * se rellena temporalmente (TABLES está vacío por diseño).
 */
describe('SchemaSyncService', () => {
	const OLD_ENV = process.env;
	const mockedPostgres = postgres as unknown as jest.Mock;
	const query = jest.fn();
	const sqlDouble = Object.assign(query, {
		unsafe: jest.fn(),
		end: jest.fn(),
	});

	beforeEach(() => {
		process.env = {
			...OLD_ENV,
			SUPABASE_URL: 'https://test.supabase.co',
			SUPABASE_ANON_KEY: 'test-key',
			SUPABASE_DB_URL: 'postgresql://test:test@localhost:5432/postgres',
			DB_SYNC: 'false',
		};
		jest.clearAllMocks();
		mockedPostgres.mockReturnValue(sqlDouble);
		query.mockResolvedValue([]);
	});

	afterEach(() => {
		TABLES.length = 0;
	});

	afterAll(() => {
		process.env = OLD_ENV;
	});

	it('skips the connection when no tables are registered', async () => {
		const report = await new SchemaSyncService().sync();
		expect(mockedPostgres).not.toHaveBeenCalled();
		expect(report).toEqual({
			checked: 0,
			created: [],
			missing: [],
			synced: true,
		});
	});

	it('does nothing when the table exists', async () => {
		TABLES.push({
			name: 'users',
			ddl: 'CREATE TABLE IF NOT EXISTS users (id uuid);',
		});
		query.mockResolvedValueOnce([{ '?column?': 1 }]);
		const report = await new SchemaSyncService().sync();
		expect(sqlDouble.unsafe).not.toHaveBeenCalled();
		expect(report).toEqual({
			checked: 1,
			created: [],
			missing: [],
			synced: true,
		});
	});

	it('warns without creating when DB_SYNC is false', async () => {
		TABLES.push({
			name: 'users',
			ddl: 'CREATE TABLE IF NOT EXISTS users (id uuid);',
		});
		const report = await new SchemaSyncService().sync();
		expect(sqlDouble.unsafe).not.toHaveBeenCalled();
		expect(report.missing).toEqual(['users']);
		expect(report.created).toEqual([]);
	});

	it('creates the missing table when DB_SYNC is true', async () => {
		process.env.DB_SYNC = 'true';
		const ddl = 'CREATE TABLE IF NOT EXISTS users (id uuid);';
		TABLES.push({ name: 'users', ddl });
		const report = await new SchemaSyncService().sync();
		expect(sqlDouble.unsafe).toHaveBeenCalledWith(ddl);
		expect(report.created).toEqual(['users']);
	});

	it('propagates connection failures (fail-fast)', async () => {
		TABLES.push({
			name: 'users',
			ddl: 'CREATE TABLE IF NOT EXISTS users (id uuid);',
		});
		query.mockRejectedValueOnce(new Error('db down'));
		await expect(new SchemaSyncService().sync()).rejects.toThrow('db down');
		expect(sqlDouble.end).toHaveBeenCalled();
	});
});
