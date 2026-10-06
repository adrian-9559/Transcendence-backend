import postgres from 'postgres';
import { logger } from '../common/logger';
import { TABLES } from './table.registry';
import { syncSchema } from './schema-sync';

jest.mock('postgres');

/**
 * Tests sin red: el módulo 'postgres' está mockeado y el registro se
 * rellena temporalmente (TABLES está vacío por diseño).
 */
describe('syncSchema', () => {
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
		jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
		mockedPostgres.mockReturnValue(sqlDouble);
		query.mockResolvedValue([]);
		// El registro ya no está vacío por diseño (profiles): cada test
		// parte de cero y registra solo lo que necesita.
		TABLES.length = 0;
	});

	afterEach(() => {
		TABLES.length = 0;
	});

	afterAll(() => {
		process.env = OLD_ENV;
	});

	it('se salta la conexión si no hay tablas registradas', async () => {
		const report = await syncSchema();
		expect(mockedPostgres).not.toHaveBeenCalled();
		expect(report).toEqual({
			checked: 0,
			created: [],
			missing: [],
			synced: true,
		});
	});

	it('no hace nada si la tabla ya existe', async () => {
		TABLES.push({
			name: 'users',
			ddl: 'CREATE TABLE IF NOT EXISTS users (id uuid);',
		});
		query.mockResolvedValueOnce([{ '?column?': 1 }]);

		const report = await syncSchema();

		expect(sqlDouble.unsafe).not.toHaveBeenCalled();
		expect(report).toEqual({
			checked: 1,
			created: [],
			missing: [],
			synced: true,
		});
	});

	it('avisa sin crear cuando DB_SYNC es false', async () => {
		TABLES.push({
			name: 'users',
			ddl: 'CREATE TABLE IF NOT EXISTS users (id uuid);',
		});

		const report = await syncSchema();

		expect(sqlDouble.unsafe).not.toHaveBeenCalled();
		expect(report.missing).toEqual(['users']);
		expect(report.created).toEqual([]);
		expect(logger.warn).toHaveBeenCalled();
	});

	it('crea la tabla que falta cuando DB_SYNC es true', async () => {
		process.env.DB_SYNC = 'true';
		const ddl = 'CREATE TABLE IF NOT EXISTS users (id uuid);';
		TABLES.push({ name: 'users', ddl });

		const report = await syncSchema();

		expect(sqlDouble.unsafe).toHaveBeenCalledWith(ddl);
		expect(report.created).toEqual(['users']);
	});

	it('ejecuta cada sentencia de un DDL múltiple por separado', async () => {
		process.env.DB_SYNC = 'true';
		TABLES.push({
			name: 'things',
			ddl: 'CREATE TABLE IF NOT EXISTS things (id uuid); ALTER TABLE things ENABLE ROW LEVEL SECURITY;',
		});

		const report = await syncSchema();

		expect(sqlDouble.unsafe).toHaveBeenCalledTimes(2);
		expect(sqlDouble.unsafe).toHaveBeenNthCalledWith(
			1,
			'CREATE TABLE IF NOT EXISTS things (id uuid)',
		);
		expect(sqlDouble.unsafe).toHaveBeenNthCalledWith(
			2,
			'ALTER TABLE things ENABLE ROW LEVEL SECURITY',
		);
		expect(report.created).toEqual(['things']);
	});

	it('omite la verificación sin SUPABASE_DB_URL', async () => {
		process.env.SUPABASE_DB_URL = '';
		delete process.env.SUPABASE_DB_URL;
		TABLES.push({
			name: 'users',
			ddl: 'CREATE TABLE IF NOT EXISTS users (id uuid);',
		});

		const report = await syncSchema();

		expect(mockedPostgres).not.toHaveBeenCalled();
		expect(report.synced).toBe(false);
		expect(logger.warn).toHaveBeenCalled();
	});

	it('propaga fallos de conexión (fail-fast) y cierra el pool', async () => {
		TABLES.push({
			name: 'users',
			ddl: 'CREATE TABLE IF NOT EXISTS users (id uuid);',
		});
		query.mockRejectedValueOnce(new Error('db down'));

		await expect(syncSchema()).rejects.toThrow('db down');
		expect(sqlDouble.end).toHaveBeenCalled();
	});
});
