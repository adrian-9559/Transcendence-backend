import {
	asAdmin,
	asUser,
	createAuthUser,
	createTestDatabase,
} from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { logger } from '../common/logger';
import {
	acceptAsAddressee,
	createPending,
	findBetween,
	listForUser,
	mapFriendshipError,
	removeBetween,
	toFriendship,
} from './friendships.repository';

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

/**
 * EN: Suites the friendships repository with RLS.
 * ES: Suite del repositorio de amistades con RLS.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('friendships.repository', () => {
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
	 * EN: Cleans friendships and silences warnings before each test.
	 * ES: Limpia amistades y silencia avisos antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
		await testDb.sql`delete from friendships`;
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
	 * EN: Suites listForUser.
	 * ES: Suite de listForUser.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('listForUser', () => {
		/**
		 * EN: Returns the rows of both directions.
		 * ES: Devuelve las filas de ambas direcciones.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns the rows of both directions', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${ME}, ${THEM}, 'accepted')`;
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${THEM}, ${ME}, 'pending')`;
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${OTHER}, ${THEM}, 'accepted')`;

			const rows = await asUser(testDb, ME, (db) => listForUser(db, ME));

			expect(rows).toHaveLength(2);
			expect(rows.map((row) => row.status).sort()).toEqual([
				'accepted',
				'pending',
			]);
		});

		/**
		 * EN: Returns an empty list without rows.
		 * ES: Devuelve una lista vacía sin filas.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns an empty list without rows', async () => {
			const rows = await asUser(testDb, ME, (db) => listForUser(db, ME));

			expect(rows).toEqual([]);
		});

		/**
		 * EN: Hides rows of other people under RLS.
		 * ES: Oculta filas ajenas bajo RLS.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('does not see the rows of other people (RLS)', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${OTHER}, ${THEM}, 'accepted')`;

			const rows = await asUser(testDb, ME, (db) => listForUser(db, ME));

			expect(rows).toEqual([]);
		});
	});

	/**
	 * EN: Suites findBetween.
	 * ES: Suite de findBetween.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('findBetween', () => {
		/**
		 * EN: Searches the pair in both directions.
		 * ES: Busca el par en ambas direcciones.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('searches the pair in both directions', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${THEM}, ${ME}, 'accepted')`;

			const forward = await asUser(testDb, ME, (db) =>
				findBetween(db, ME, THEM),
			);
			const backward = await asUser(testDb, ME, (db) =>
				findBetween(db, THEM, ME),
			);

			expect(forward?.status).toBe('accepted');
			expect(backward?.status).toBe('accepted');
		});

		/**
		 * EN: Resolves null without a relation.
		 * ES: Resuelve nulo sin relación.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('resolves null without a relation', async () => {
			const row = await asUser(testDb, ME, (db) => findBetween(db, ME, THEM));

			expect(row).toBeNull();
		});

		/**
		 * EN: Hides relations of other people under RLS.
		 * ES: Oculta relaciones ajenas bajo RLS.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('does not see a relation between other people (RLS)', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${OTHER}, ${THEM}, 'accepted')`;

			const row = await asUser(testDb, ME, (db) =>
				findBetween(db, OTHER, THEM),
			);

			expect(row).toBeNull();
		});
	});

	/**
	 * EN: Suites createPending.
	 * ES: Suite de createPending.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('createPending', () => {
		/**
		 * EN: Inserts the directed row.
		 * ES: Inserta la fila dirigida.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('inserts the directed row', async () => {
			const row = await asUser(testDb, ME, (db) => createPending(db, ME, THEM));

			expect(row.requesterId).toBe(ME);
			expect(row.addresseeId).toBe(THEM);
			expect(row.status).toBe('pending');
			expect(typeof row.createdAt).toBe('string');
		});

		/**
		 * EN: Rejects a second request in the same direction.
		 * ES: Rechaza una segunda solicitud en la misma dirección.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('rejects a second request in the same direction (PK del par)', async () => {
			await asUser(testDb, ME, (db) => createPending(db, ME, THEM));

			await expect(
				asUser(testDb, ME, (db) => createPending(db, ME, THEM)),
			).rejects.toThrow();
		});
	});

	/**
	 * EN: Suites acceptAsAddressee.
	 * ES: Suite de acceptAsAddressee.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('acceptAsAddressee', () => {
		/**
		 * EN: Updates only the pending directed row.
		 * ES: Actualiza solo la fila dirigida pendiente.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('updates only the pending directed row', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${ME}, ${THEM}, 'pending')`;

			const row = await asUser(testDb, THEM, (db) =>
				acceptAsAddressee(db, ME, THEM),
			);

			expect(row.status).toBe('accepted');
		});

		/**
		 * EN: Throws when the row is not pending.
		 * ES: Lanza cuando la fila no está pendiente.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('does nothing when the row is not pending', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${ME}, ${THEM}, 'accepted')`;

			await expect(
				asUser(testDb, THEM, (db) => acceptAsAddressee(db, ME, THEM)),
			).rejects.toThrow();
		});

		/**
		 * EN: Rejects the accept when the caller is not the addressee.
		 * ES: Rechaza la aceptación cuando no llama el destinatario.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('is rejected when the caller is not the addressee (RLS)', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${ME}, ${THEM}, 'pending')`;

			await expect(
				asUser(testDb, OTHER, (db) => acceptAsAddressee(db, ME, THEM)),
			).rejects.toThrow();
		});
	});

	/**
	 * EN: Suites removeBetween.
	 * ES: Suite de removeBetween.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('removeBetween', () => {
		/**
		 * EN: Deletes in both directions.
		 * ES: Borra en ambas direcciones.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('deletes in both directions', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${THEM}, ${ME}, 'accepted')`;

			await asUser(testDb, ME, (db) => removeBetween(db, ME, THEM));

			const rows = await asAdmin(testDb, (db) => listForUser(db, ME));
			expect(rows).toEqual([]);
		});

		/**
		 * EN: Resolves undefined when there is no row.
		 * ES: Resuelve indefinido cuando no hay fila.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('is idempotent: no row, no error', async () => {
			await expect(
				asUser(testDb, ME, (db) => removeBetween(db, ME, THEM)),
			).resolves.toBeUndefined();
		});
	});

	/**
	 * EN: Suites toFriendship.
	 * ES: Suite de toFriendship.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('toFriendship', () => {
		/**
		 * EN: Maps a row to the contract.
		 * ES: Mapea una fila al contrato.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('maps a row to the contract', () => {
			expect(
				toFriendship({
					requesterId: ME,
					addresseeId: THEM,
					status: 'accepted',
					createdAt: '2024-01-01T00:00:00.000Z',
				}),
			).toEqual({ status: 'accepted', createdAt: '2024-01-01T00:00:00.000Z' });
		});

		/**
		 * EN: Falls back to pending on unknown status.
		 * ES: Usa pendiente con estado desconocido.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('falls back to pending on unknown status, never a 500', () => {
			expect(
				toFriendship({
					requesterId: ME,
					addresseeId: THEM,
					status: 'weird',
					createdAt: '2024-01-01T00:00:00.000Z',
				}).status,
			).toBe('pending');
		});
	});

	/**
	 * EN: Suites mapFriendshipError.
	 * ES: Suite de mapFriendshipError.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('mapFriendshipError', () => {
		/**
		 * EN: Hides engine details behind a generic message.
		 * ES: Oculta detalles del motor tras un mensaje genérico.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('hides engine details behind a generic message', () => {
			const error = mapFriendshipError(
				Object.assign(
					new Error('duplicate key value violates unique constraint'),
					{
						code: '23505',
					},
				),
				'write',
			);

			expect(error.status).toBe(500);
			expect(error.message).toBe('Friends are unavailable');
			expect(error.message).not.toContain('constraint');
		});

		/**
		 * EN: Turns a rejected RLS into a 401.
		 * ES: Convierte un RLS rechazado en 401.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('turns a rejected RLS into a 401', () => {
			const error = mapFriendshipError(
				Object.assign(new Error('permission denied for table friendships'), {
					code: '42501',
				}),
				'read',
			);

			expect(error.status).toBe(401);
		});
	});
});
