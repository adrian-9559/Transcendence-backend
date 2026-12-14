import { sql } from 'drizzle-orm';
import { withRls } from '../database/rls';
import { createTestDatabase, createAuthUser } from './pglite';

const alice = '11111111-1111-4111-8111-111111111111';
const bob = '22222222-2222-4222-8222-222222222222';

/**
 * EN: Test suite for the PGlite test database helper.
 * ES: Suite de pruebas del ayudante de base de datos de pruebas PGlite.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('pglite helper', () => {
	/**
	 * EN: Boots the schema, roles and policies.
	 * ES: Levanta el esquema, los roles y las políticas.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('levanta el esquema, los roles y las políticas', async () => {
		const testDb = await createTestDatabase();
		try {
			const tables = await testDb.sql<{ table_name: string }[]>`
				select table_name from information_schema.tables
				where table_schema = 'public' order by table_name
			`;
			expect(tables.map((t) => t.table_name)).toEqual([
				'achievement_progress',
				'achievements',
				'friendships',
				'group_members',
				'groups',
				'matches',
				'messages',
				'profiles',
			]);

			const policies = await testDb.sql<{ policyname: string }[]>`
				select policyname from pg_policies
				where schemaname = 'public' order by policyname
			`;
			expect(policies.length).toBe(19);
		} finally {
			await testDb.close();
		}
	});

	/**
	 * EN: Applies RLS so users cannot see another user's messages.
	 * ES: Aplica la RLS para que un usuario no vea los mensajes de otro.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('aplica la RLS: un usuario no ve los mensajes de otro', async () => {
		const testDb = await createTestDatabase();
		try {
			await createAuthUser(testDb.sql, alice);
			await createAuthUser(testDb.sql, bob);
			await testDb.sql`insert into messages (sender_id, recipient_id, body)
				values (${alice}, ${bob}, 'hola')`;

			const asAlice = await withRls(
				testDb.db,
				'authenticated',
				alice,
				async (tx) => tx.execute(sql`select count(*)::int as n from messages`),
			);
			const asBob = await withRls(testDb.db, 'authenticated', bob, async (tx) =>
				tx.execute(sql`select count(*)::int as n from messages`),
			);
			const asAdmin = await withRls(
				testDb.db,
				'service_role',
				null,
				async (tx) => tx.execute(sql`select count(*)::int as n from messages`),
			);

			expect(asAlice[0].n).toBe(1);
			expect(asBob[0].n).toBe(1);
			expect(asAdmin[0].n).toBe(1);
		} finally {
			await testDb.close();
		}
	});
});
