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

describe('friendships.repository', () => {
	let testDb: TestDatabase;

	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ME);
		await createAuthUser(testDb.sql, THEM);
		await createAuthUser(testDb.sql, OTHER);
	});

	afterAll(async () => {
		await testDb.close();
	});

	beforeEach(async () => {
		jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
		await testDb.sql`delete from friendships`;
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('listForUser', () => {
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

		it('returns an empty list without rows', async () => {
			const rows = await asUser(testDb, ME, (db) => listForUser(db, ME));

			expect(rows).toEqual([]);
		});

		it('does not see the rows of other people (RLS)', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${OTHER}, ${THEM}, 'accepted')`;

			const rows = await asUser(testDb, ME, (db) => listForUser(db, ME));

			expect(rows).toEqual([]);
		});
	});

	describe('findBetween', () => {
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

		it('resolves null without a relation', async () => {
			const row = await asUser(testDb, ME, (db) => findBetween(db, ME, THEM));

			expect(row).toBeNull();
		});

		it('does not see a relation between other people (RLS)', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${OTHER}, ${THEM}, 'accepted')`;

			const row = await asUser(testDb, ME, (db) =>
				findBetween(db, OTHER, THEM),
			);

			expect(row).toBeNull();
		});
	});

	describe('createPending', () => {
		it('inserts the directed row', async () => {
			const row = await asUser(testDb, ME, (db) => createPending(db, ME, THEM));

			expect(row.requesterId).toBe(ME);
			expect(row.addresseeId).toBe(THEM);
			expect(row.status).toBe('pending');
			expect(typeof row.createdAt).toBe('string');
		});

		it('rejects a second request in the same direction (PK del par)', async () => {
			await asUser(testDb, ME, (db) => createPending(db, ME, THEM));

			await expect(
				asUser(testDb, ME, (db) => createPending(db, ME, THEM)),
			).rejects.toThrow();
		});
	});

	describe('acceptAsAddressee', () => {
		it('updates only the pending directed row', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${ME}, ${THEM}, 'pending')`;

			const row = await asUser(testDb, THEM, (db) =>
				acceptAsAddressee(db, ME, THEM),
			);

			expect(row.status).toBe('accepted');
		});

		it('does nothing when the row is not pending', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${ME}, ${THEM}, 'accepted')`;

			await expect(
				asUser(testDb, THEM, (db) => acceptAsAddressee(db, ME, THEM)),
			).rejects.toThrow();
		});

		it('is rejected when the caller is not the addressee (RLS)', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${ME}, ${THEM}, 'pending')`;

			await expect(
				asUser(testDb, OTHER, (db) => acceptAsAddressee(db, ME, THEM)),
			).rejects.toThrow();
		});
	});

	describe('removeBetween', () => {
		it('deletes in both directions', async () => {
			await testDb.sql`insert into friendships (requester_id, addressee_id, status)
				values (${THEM}, ${ME}, 'accepted')`;

			await asUser(testDb, ME, (db) => removeBetween(db, ME, THEM));

			const rows = await asAdmin(testDb, (db) => listForUser(db, ME));
			expect(rows).toEqual([]);
		});

		it('is idempotent: no row, no error', async () => {
			await expect(
				asUser(testDb, ME, (db) => removeBetween(db, ME, THEM)),
			).resolves.toBeUndefined();
		});
	});

	describe('toFriendship', () => {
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

	describe('mapFriendshipError', () => {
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
