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

describe('groups.repository', () => {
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
		await testDb.sql`delete from group_members`;
		await testDb.sql`delete from groups`;
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('createGroupRow', () => {
		it('inserts the group with the creator', async () => {
			const row = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);

			expect(row.name).toBe('Chat');
			expect(row.createdBy).toBe(ME);
			expect(typeof row.createdAt).toBe('string');
		});

		it('rejects a name outside the allowed length (CHECK)', async () => {
			await expect(
				asUser(testDb, ME, (db) => createGroupRow(db, '', ME)),
			).rejects.toThrow();
		});
	});

	describe('listMyGroupIds', () => {
		it('returns the group ids of the member rows', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);
			await asAdmin(testDb, (db) => addMembers(db, group.id, [ME, THEM]));

			const ids = await asUser(testDb, ME, (db) => listMyGroupIds(db, ME));

			expect(ids).toEqual([group.id]);
		});

		it('returns an empty list without rows', async () => {
			const ids = await asUser(testDb, ME, (db) => listMyGroupIds(db, ME));

			expect(ids).toEqual([]);
		});
	});

	describe('getGroupRow', () => {
		it('returns the row or null', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);

			const row = await asUser(testDb, ME, (db) => getGroupRow(db, group.id));

			expect(row?.id).toBe(group.id);
			expect(row?.name).toBe('Chat');
		});

		it('resolves null without a row', async () => {
			const row = await asUser(testDb, ME, (db) =>
				getGroupRow(db, '44444444-4444-4444-8444-444444444444'),
			);

			expect(row).toBeNull();
		});

		it('does not see a group the user is not in (RLS)', async () => {
			const group = await asUser(testDb, OTHER, (db) =>
				createGroupRow(db, 'Sala privada', OTHER),
			);

			const row = await asUser(testDb, ME, (db) => getGroupRow(db, group.id));

			expect(row).toBeNull();
		});
	});

	describe('isGroupMember', () => {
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

	describe('listMembers', () => {
		it('returns the member ids', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);
			await asAdmin(testDb, (db) => addMembers(db, group.id, [ME, THEM]));

			const members = await asAdmin(testDb, (db) => listMembers(db, group.id));

			expect(members.sort()).toEqual([ME, THEM].sort());
		});
	});

	describe('addMembers', () => {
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

	describe('removeMember', () => {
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

	describe('deleteGroup', () => {
		it('deletes by id', async () => {
			const group = await asUser(testDb, ME, (db) =>
				createGroupRow(db, 'Chat', ME),
			);

			await asAdmin(testDb, (db) => deleteGroup(db, group.id));

			const row = await asAdmin(testDb, (db) => getGroupRow(db, group.id));
			expect(row).toBeNull();
		});
	});

	describe('mapGroupError', () => {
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
