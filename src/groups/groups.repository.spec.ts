import {
	asAdmin,
	asUser,
	createAuthUser,
	createTestDatabase,
} from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { logger } from '../common/logger';
import {
	addMembers,
	createGroupRow,
	deleteGroup,
	getGroupRow,
	isGroupMember,
	listMembers,
	listMyGroupIds,
	mapGroupError,
	removeMember,
} from './groups.repository';

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

/**
 * EN: Suites the groups repository with RLS.
 * ES: Suite del repositorio de grupos con RLS.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('groups.repository', () => {
	let testDb: TestDatabase;

	/**
	 * EN: Creates the test database with auth users once.
	 * ES: Crea la base de datos de test con usuarios una vez.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ME);
		await createAuthUser(testDb.sql, THEM);
		await createAuthUser(testDb.sql, OTHER);
	});

	/**
	 * EN: Closes the test database.
	 * ES: Cierra la base de datos de test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterAll(async () => {
		await testDb.close();
	});

	/**
	 * EN: Cleans group tables and silences warnings before each test.
	 * ES: Limpia tablas de grupos y silencia avisos antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
		await testDb.sql`delete from group_members`;
		await testDb.sql`delete from groups`;
	});

	/**
	 * EN: Restores all mocks after each test.
	 * ES: Restaura todos los dobles después de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterEach(() => {
		jest.restoreAllMocks();
	});

	/**
	 * EN: Suites createGroupRow.
	 * ES: Suite de createGroupRow.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('createGroupRow', () => {
		/**
		 * EN: Inserts the group with the creator.
		 * ES: Inserta el grupo con el creador.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('inserts the group with the creator', async () => {
			const row = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);

			expect(row.name).toBe('Chat');
			expect(row.createdBy).toBe(ME);
			expect(typeof row.createdAt).toBe('string');
		});

		/**
		 * EN: Rejects a name outside the allowed length.
		 * ES: Rechaza un nombre fuera de la longitud permitida.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('rejects a name outside the allowed length (CHECK)', async () => {
			await expect(
				asUser(testDb, ME, (db) => createGroupRow(db, '', ME)),
			).rejects.toThrow();
		});
	});

	/**
	 * EN: Suites listMyGroupIds.
	 * ES: Suite de listMyGroupIds.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('listMyGroupIds', () => {
		/**
		 * EN: Returns the group ids of the member rows.
		 * ES: Devuelve los ids de grupo de las filas miembro.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns the group ids of the member rows', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);
			await asAdmin(testDb, (db) => addMembers(db, group.id, [ME, THEM]));

			const ids = await asUser(testDb, ME, (db) => listMyGroupIds(db, ME));

			expect(ids).toEqual([group.id]);
		});

		/**
		 * EN: Returns an empty list without rows.
		 * ES: Devuelve una lista vacía sin filas.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns an empty list without rows', async () => {
			const ids = await asUser(testDb, ME, (db) => listMyGroupIds(db, ME));

			expect(ids).toEqual([]);
		});
	});

	/**
	 * EN: Suites getGroupRow.
	 * ES: Suite de getGroupRow.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('getGroupRow', () => {
		/**
		 * EN: Returns the row or null.
		 * ES: Devuelve la fila o nulo.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns the row or null', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);

			const row = await asUser(testDb, ME, (db) => getGroupRow(db, group.id));

			expect(row?.id).toBe(group.id);
			expect(row?.name).toBe('Chat');
		});

		/**
		 * EN: Resolves null without a row.
		 * ES: Resuelve nulo sin fila.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('resolves null without a row', async () => {
			const row = await asUser(testDb, ME, (db) =>
				getGroupRow(db, '44444444-4444-4444-8444-444444444444'),
			);

			expect(row).toBeNull();
		});

		/**
		 * EN: Hides groups where the user is not in.
		 * ES: Oculta grupos donde el usuario no está.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('does not see a group the user is not in (RLS)', async () => {
			const group = await asUser(testDb, OTHER, (db) =>
				createGroupRow(db, 'Sala privada', OTHER),
			);

			const row = await asUser(testDb, ME, (db) => getGroupRow(db, group.id));

			expect(row).toBeNull();
		});
	});

	/**
	 * EN: Suites isGroupMember.
	 * ES: Suite de isGroupMember.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('isGroupMember', () => {
		/**
		 * EN: Returns true with a membership row.
		 * ES: Devuelve verdadero con fila de membresía.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('is true with a membership row', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);
			await asAdmin(testDb, (db) => addMembers(db, group.id, [ME]));

			const member = await asUser(testDb, ME, (db) =>
				isGroupMember(db, group.id, ME),
			);

			expect(member).toBe(true);
		});

		/**
		 * EN: Returns false without a row.
		 * ES: Devuelve falso sin fila.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('is false without a row', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);

			const member = await asUser(testDb, ME, (db) =>
				isGroupMember(db, group.id, THEM),
			);

			expect(member).toBe(false);
		});
	});

	/**
	 * EN: Suites listMembers.
	 * ES: Suite de listMembers.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('listMembers', () => {
		/**
		 * EN: Returns the member ids.
		 * ES: Devuelve los ids de miembros.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns the member ids', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);
			await asAdmin(testDb, (db) => addMembers(db, group.id, [ME, THEM]));

			const members = await asAdmin(testDb, (db) => listMembers(db, group.id));

			expect(members.sort()).toEqual([ME, THEM].sort());
		});
	});

	/**
	 * EN: Suites addMembers.
	 * ES: Suite de addMembers.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('addMembers', () => {
		/**
		 * EN: Upserts on the pair key idempotently.
		 * ES: Inserta o ignora por clave de par de forma idempotente.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('upserts on the pair key (idempotente)', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);

			await asAdmin(testDb, (db) => addMembers(db, group.id, [ME, THEM]));
			await asAdmin(testDb, (db) => addMembers(db, group.id, [ME]));

			const members = await asAdmin(testDb, (db) => listMembers(db, group.id));
			expect(members.sort()).toEqual([ME, THEM].sort());
		});
	});

	/**
	 * EN: Suites removeMember.
	 * ES: Suite de removeMember.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('removeMember', () => {
		/**
		 * EN: Deletes the pair row.
		 * ES: Borra la fila del par.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('deletes the pair row', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);
			await asAdmin(testDb, (db) => addMembers(db, group.id, [ME, THEM]));

			await asAdmin(testDb, (db) => removeMember(db, group.id, THEM));

			const members = await asAdmin(testDb, (db) => listMembers(db, group.id));
			expect(members).toEqual([ME]);
		});
	});

	/**
	 * EN: Suites deleteGroup.
	 * ES: Suite de deleteGroup.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('deleteGroup', () => {
		/**
		 * EN: Deletes by id.
		 * ES: Borra por identificador.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('deletes by id', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);

			await asAdmin(testDb, (db) => deleteGroup(db, group.id));

			const row = await asAdmin(testDb, (db) => getGroupRow(db, group.id));
			expect(row).toBeNull();
		});
	});

	/**
	 * EN: Suites mapGroupError.
	 * ES: Suite de mapGroupError.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('mapGroupError', () => {
		/**
		 * EN: Hides engine details behind a generic message.
		 * ES: Oculta detalles del motor tras un mensaje genérico.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('hides engine details behind a generic message', () => {
			const error = mapGroupError(
				Object.assign(
					new Error('violates check constraint "groups_name_check"'),
					{
						code: '23514',
					},
				),
				'write',
			);

			expect(error.status).toBe(500);
			expect(error.message).toBe('Groups are unavailable');
			expect(error.message).not.toContain('constraint');
		});

		/**
		 * EN: Turns a rejected RLS into a 401.
		 * ES: Convierte un RLS rechazado en 401.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('turns a rejected RLS into a 401', () => {
			const error = mapGroupError(
				Object.assign(new Error('permission denied for table groups'), {
					code: '42501',
				}),
				'read',
			);

			expect(error.status).toBe(401);
		});
	});
});
