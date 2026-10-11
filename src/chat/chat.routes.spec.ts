import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
	getUserScopedClient,
} from '../supabase/supabase.client';
import { stubProfilesTable } from '../testing/supabase.fixtures';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
	getUserScopedClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

jest.mock('../common/logger', () => ({
	logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';

const getUser = jest.fn();
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

describe('GET /api/chat/:friendId/messages', () => {
	beforeEach(() => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { getUser },
		} as never);
		getUser.mockReset();
	});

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
		const stub = stubProfilesTable();
		stub.maybeSingle.mockResolvedValue({
			data: {
				requester_id: ME,
				addressee_id: THEM,
				status: 'accepted',
				created_at: '2024-01-01T00:00:00.000Z',
			},
			error: null,
		});
		stub.limit.mockResolvedValue({
			data: [
				{
					id: 'm1',
					sender_id: ME,
					recipient_id: THEM,
					body: 'hola',
					created_at: '2024-01-01T00:00:00.000Z',
				},
			],
			error: null,
		});
		getUser.mockResolvedValue({
			data: { user: { id: ME } },
			error: null,
		});
		jest.mocked(getUserScopedClient).mockReturnValue(stub.client as never);

		const res = await client.get(`/api/chat/${THEM}/messages`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			messages: [
				{
					id: 'm1',
					from: ME,
					to: THEM,
					body: 'hola',
					at: '2024-01-01T00:00:00.000Z',
				},
			],
		});
	});

	it('404 sin amistad aceptada', async () => {
		const stub = stubProfilesTable();
		stub.maybeSingle.mockResolvedValue({ data: null, error: null });
		getUser.mockResolvedValue({
			data: { user: { id: ME } },
			error: null,
		});
		jest.mocked(getUserScopedClient).mockReturnValue(stub.client as never);

		const res = await client.get(`/api/chat/${THEM}/messages`).set(AUTH);

		expect(res.status).toBe(404);
		expect(apiError(res).code).toBe('NOT_FOUND');
	});
});

describe('GET /api/chat/conversations', () => {
	beforeEach(() => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { getUser },
		} as never);
		getUser.mockReset();
	});

	it('401 sin cabecera Authorization', async () => {
		const res = await client.get('/api/chat/conversations');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
	});

	it('200 con una fila por amigo aunque el hilo esté vacío', async () => {
		const stub = stubProfilesTable();
		stub.setOrResult({
			data: [
				{
					requester_id: ME,
					addressee_id: THEM,
					status: 'accepted',
					created_at: '2024-01-01T00:00:00.000Z',
				},
			],
			error: null,
		});
		stub.limit.mockResolvedValue({ data: [], error: null });
		getUser.mockResolvedValue({
			data: { user: { id: ME } },
			error: null,
		});
		jest.mocked(getUserScopedClient).mockReturnValue(stub.client as never);
		const adminStub = stubProfilesTable();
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
			...adminStub.client,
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
