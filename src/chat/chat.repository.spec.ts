import { sql } from 'drizzle-orm';
import {
	asAdmin,
	asUser,
	createAuthUser,
	createTestDatabase,
} from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { logger } from '../common/logger';
import { addMembers } from '../groups/groups.repository';
import {
	latestMessage,
	listGroupMessages,
	listMessages,
	mapChatError,
	saveGroupMessage,
	saveMessage,
	toChatMessage,
} from './chat.repository';

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

describe('chat.repository', () => {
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
		await testDb.sql`delete from messages`;
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('saveMessage', () => {
		it('inserts the row and maps it to the contract', async () => {
			const saved = await asUser(testDb, ME, (db) =>
				saveMessage(db, ME, THEM, 'hola'),
			);

			expect(saved.from).toBe(ME);
			expect(saved.to).toBe(THEM);
			expect(saved.body).toBe('hola');
			expect(typeof saved.at).toBe('string');
		});

		it('rejects a body outside the allowed length (CHECK)', async () => {
			await expect(
				asUser(testDb, ME, (db) => saveMessage(db, ME, THEM, '')),
			).rejects.toThrow();
		});

		it('cannot write in the name of another user (RLS)', async () => {
			await expect(
				asUser(testDb, OTHER, (db) => saveMessage(db, ME, THEM, 'hola')),
			).rejects.toThrow();
		});
	});

	describe('listMessages', () => {
		it('reads descending and returns ascending, so limit cuts the latest', async () => {
			await testDb.sql`insert into messages (sender_id, recipient_id, body, created_at) values
				(${ME}, ${THEM}, 'uno', '2024-01-01T10:00:00Z'),
				(${ME}, ${THEM}, 'dos', '2024-01-01T11:00:00Z'),
				(${ME}, ${THEM}, 'tres', '2024-01-01T12:00:00Z')`;

			const messages = await asUser(testDb, ME, (db) =>
				listMessages(db, ME, THEM, { limit: 2 }),
			);

			expect(messages.map((m) => m.body)).toEqual(['dos', 'tres']);
		});

		it('returns an empty list without rows', async () => {
			const messages = await asUser(testDb, ME, (db) =>
				listMessages(db, ME, THEM, { limit: 10 }),
			);

			expect(messages).toEqual([]);
		});

		it('paginates with the before cursor', async () => {
			await testDb.sql`insert into messages (sender_id, recipient_id, body, created_at) values
				(${ME}, ${THEM}, 'uno', '2024-01-01T10:00:00Z'),
				(${ME}, ${THEM}, 'dos', '2024-01-01T11:00:00Z')`;

			const messages = await asUser(testDb, ME, (db) =>
				listMessages(db, ME, THEM, {
					limit: 10,
					before: '2024-01-01T11:00:00Z',
				}),
			);

			expect(messages.map((m) => m.body)).toEqual(['uno']);
		});

		it('does not see the conversation of other people (RLS)', async () => {
			await testDb.sql`insert into messages (sender_id, recipient_id, body, created_at)
				values (${OTHER}, ${THEM}, 'privado', '2024-01-01T10:00:00Z')`;

			const messages = await asUser(testDb, ME, (db) =>
				listMessages(db, ME, THEM, { limit: 10 }),
			);

			expect(messages).toEqual([]);
		});
	});

	describe('listGroupMessages', () => {
		it('filters by group and returns ascending', async () => {
			// La RLS exige ser miembro del grupo para escribir en él.
			const groupId = '55555555-5555-4555-8555-555555555555';
			await asAdmin(testDb, (db) => {
				void db;
				return db.execute(
					sql`insert into groups (id, name, created_by) values (${groupId}, 'Chat', ${ME})`,
				);
			});
			await asAdmin(testDb, (db) => addMembers(db, groupId, [ME]));

			const saved = await asUser(testDb, ME, (db) =>
				saveGroupMessage(db, ME, groupId, 'hola grupo'),
			);

			const messages = await asAdmin(testDb, (db) =>
				listGroupMessages(db, groupId, { limit: 10 }),
			);

			expect(messages).toHaveLength(1);
			expect(messages[0].id).toBe(saved.id);
			expect(messages[0].to).toBe(groupId);
		});

		it('cannot write in a group the user is not in (RLS)', async () => {
			const groupId = '66666666-6666-4666-8666-666666666666';
			await asAdmin(testDb, (db) => {
				void db;
				return db.execute(
					sql`insert into groups (id, name, created_by) values (${groupId}, 'Chat', ${ME})`,
				);
			});

			await expect(
				asUser(testDb, OTHER, (db) =>
					saveGroupMessage(db, OTHER, groupId, 'hola grupo'),
				),
			).rejects.toThrow();
		});

		it('returns an empty list without rows', async () => {
			const messages = await asAdmin(testDb, (db) =>
				listGroupMessages(db, '77777777-7777-4777-8777-777777777777', {
					limit: 10,
				}),
			);

			expect(messages).toEqual([]);
		});
	});

	describe('latestMessage', () => {
		it('returns the single latest message', async () => {
			await testDb.sql`insert into messages (sender_id, recipient_id, body, created_at) values
				(${ME}, ${THEM}, 'uno', '2024-01-01T10:00:00Z'),
				(${ME}, ${THEM}, 'dos', '2024-01-01T11:00:00Z')`;

			const latest = await asUser(testDb, ME, (db) =>
				latestMessage(db, ME, THEM),
			);

			expect(latest?.body).toBe('dos');
		});

		it('returns null on an empty thread', async () => {
			const latest = await asUser(testDb, ME, (db) =>
				latestMessage(db, ME, THEM),
			);

			expect(latest).toBeNull();
		});
	});

	describe('toChatMessage', () => {
		it('maps a row to the contract', () => {
			expect(
				toChatMessage({
					id: 'm1',
					senderId: ME,
					recipientId: THEM,
					groupId: null,
					body: 'hola',
					createdAt: '2024-01-01T00:00:00.000Z',
				}),
			).toEqual({
				id: 'm1',
				from: ME,
				to: THEM,
				body: 'hola',
				at: '2024-01-01T00:00:00.000Z',
			});
		});
	});

	describe('mapChatError', () => {
		it('hides engine details behind a generic message', () => {
			const error = mapChatError(
				Object.assign(
					new Error('null value in column "body" violates not-null constraint'),
					{
						code: '23502',
					},
				),
				'write',
			);

			expect(error.status).toBe(500);
			expect(error.message).toBe('Chat is unavailable');
			expect(error.message).not.toContain('constraint');
		});

		it('turns a rejected RLS into a 401', () => {
			const error = mapChatError(
				Object.assign(new Error('permission denied for table messages'), {
					code: '42501',
				}),
				'read',
			);

			expect(error.status).toBe(401);
		});
	});
});
