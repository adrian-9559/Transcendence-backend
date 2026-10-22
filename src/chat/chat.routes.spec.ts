import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

jest.mock('../common/logger', () => ({
	logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const MESSAGE_ID = '77777777-7777-4777-8777-777777777777';

const getUser = jest.fn();
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

describe('chat.routes', () => {
	let testDb: TestDatabase;

	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ME);
		await createAuthUser(testDb.sql, THEM);
		useTestDatabase(testDb);
	});

	afterAll(async () => {
		await closeTestDatabase();
		await testDb.close();
	});

	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { getUser },
		} as never);
		getUser.mockReset();
		await testDb.sql`delete from messages`;
		await testDb.sql`delete from friendships`;
	});

	describe('GET /api/chat/:friendId/messages', () => {
		it('401 sin cabecera Authorization', async () => {
			const res = await client.get(`/api/chat/${THEM}/messages`);

			expect(res.status).toBe(401);
			expect(apiError(res).message).toBe('Missing Authorization header');
		});

		it('400 con un UUID inválido', async () => {
			const res = await client.get('/api/chat/no-uuid/messages').set(AUTH);

			expect(res.status).toBe(400);
			expect(apiError(res).code).toBe('BAD_REQUEST');
		});

		it('400 con query inválida', async () => {
			getUser.mockResolvedValue({
				data: { user: { id: ME } },
				error: null,
			});

			const res = await client
				.get(`/api/chat/${THEM}/messages?limit=500`)
				.set(AUTH);

			expect(res.status).toBe(400);
			expect(apiError(res).code).toBe('BAD_REQUEST');
		});

		it('200 con el historial entre amigos', async () => {
			await testDb.sql`insert into friendships
				(requester_id, addressee_id, status, created_at)
				values (${ME}, ${THEM}, 'accepted', '2024-01-01T00:00:00Z')`;
			await testDb.sql`insert into messages
				(id, sender_id, recipient_id, body, created_at)
				values (${MESSAGE_ID}, ${ME}, ${THEM}, 'hola', '2024-01-01T00:00:00Z')`;
			getUser.mockResolvedValue({
				data: { user: { id: ME } },
				error: null,
			});

			const res = await client.get(`/api/chat/${THEM}/messages`).set(AUTH);

			expect(res.status).toBe(200);
			expect(data(res)).toEqual({
				messages: [
					{
						id: MESSAGE_ID,
						from: ME,
						to: THEM,
						body: 'hola',
						at: '2024-01-01T00:00:00.000Z',
					},
				],
			});
		});

		it('404 sin amistad aceptada', async () => {
			getUser.mockResolvedValue({
				data: { user: { id: ME } },
				error: null,
			});

			const res = await client.get(`/api/chat/${THEM}/messages`).set(AUTH);

			expect(res.status).toBe(404);
			expect(apiError(res).code).toBe('NOT_FOUND');
		});
	});

	describe('GET /api/chat/conversations', () => {
		it('401 sin cabecera Authorization', async () => {
			const res = await client.get('/api/chat/conversations');

			expect(res.status).toBe(401);
			expect(apiError(res).message).toBe('Missing Authorization header');
		});

		it('200 con una fila por amigo aunque el hilo esté vacío', async () => {
			await testDb.sql`insert into friendships
				(requester_id, addressee_id, status, created_at)
				values (${ME}, ${THEM}, 'accepted', '2024-01-01T00:00:00Z')`;
			getUser.mockResolvedValue({
				data: { user: { id: ME } },
				error: null,
			});
			const getUserById = jest.fn().mockResolvedValue({
				data: {
					user: {
						id: THEM,
						email: 'grace@example.com',
						user_metadata: {},
						created_at: '2024-01-01T00:00:00.000Z',
						last_sign_in_at: null,
					},
				},
				error: null,
			});
			jest.mocked(getSupabaseAdminClient).mockReturnValue({
				auth: { admin: { getUserById } },
			} as never);

			const res = await client.get('/api/chat/conversations').set(AUTH);

			expect(res.status).toBe(200);
			expect(data(res)).toEqual({
				conversations: [
					{
						peer: expect.objectContaining({
							id: THEM,
							email: 'grace@example.com',
						}),
						lastMessage: null,
					},
				],
			});
		});
	});
});
