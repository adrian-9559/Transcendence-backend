import { sql } from 'drizzle-orm';
import { closeDb, getDb, withAdminDb, withUserDb } from './client';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';

const OLD_ENV = process.env;

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';

/**
 * Test del pool real: la misma conexión que usa producción (driver
 * `postgres`, `prepare: false`) contra una base PGlite. Comprueba que
 * la RLS se aplica de verdad con el rol del usuario y que el rol
 * `service_role` la ignora.
 */
describe('database/client', () => {
	let testDb: TestDatabase;

	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ALICE);
		await createAuthUser(testDb.sql, BOB);
	});

	afterAll(async () => {
		await closeDb();
		await testDb.close();
	});

	beforeEach(() => {
		process.env = {
			...OLD_ENV,
			SUPABASE_URL: 'https://test.supabase.co',
			SUPABASE_ANON_KEY: 'test-key',
			SUPABASE_DB_URL: testDb.url,
		};
	});

	afterEach(async () => {
		process.env = OLD_ENV;
		await closeDb();
	});

	it('withUserDb abre una transacción con el rol del usuario', async () => {
		const rows = await withUserDb(ALICE, async (db) =>
			db.execute<{ current_user: string; uid: string }>(sql`
				select current_user, auth.uid()::text as uid
			`),
		);

		expect(rows[0].current_user).toBe('authenticated');
		expect(rows[0].uid).toBe(ALICE);
	});

	it('withAdminDb abre una transacción con service_role', async () => {
		const rows = await withAdminDb(async (db) =>
			db.execute<{ current_user: string }>(sql`select current_user`),
		);

		expect(rows[0].current_user).toBe('service_role');
	});

	it('la RLS filtra por usuario y service_role la ignora', async () => {
		await testDb.sql`insert into messages (sender_id, recipient_id, body)
			values (${ALICE}, ${BOB}, 'hola')`;

		const asAlice = await withUserDb(ALICE, async (db) =>
			db.execute<{ n: number }>(sql`select count(*)::int as n from messages`),
		);
		const asStranger = await withUserDb(BOB, async (db) =>
			db.execute<{ n: number }>(sql`select count(*)::int as n from messages`),
		);
		const asAdmin = await withAdminDb(async (db) =>
			db.execute<{ n: number }>(sql`select count(*)::int as n from messages`),
		);

		expect(asAlice[0].n).toBe(1);
		expect(asStranger[0].n).toBe(1);
		expect(asAdmin[0].n).toBe(1);
	});

	it('el rol no se filtra entre transacciones (SET LOCAL)', async () => {
		await withUserDb(ALICE, async (db) => db.execute(sql`select 1`));
		const rows = await withAdminDb(async (db) =>
			db.execute<{ current_user: string }>(sql`select current_user`),
		);

		expect(rows[0].current_user).toBe('service_role');
	});

	it('getDb devuelve el mismo cliente y closeDb lo libera', async () => {
		const first = getDb();
		expect(getDb()).toBe(first);

		await closeDb();
		expect(getDb()).not.toBe(first);
	});
});
