import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '../common/logger';
import {
	stubProfilesTable,
	type ProfilesTableStub,
} from '../testing/supabase.fixtures';
import {
	latestMessage,
	listGroupMessages,
	listMessages,
	mapChatError,
	saveMessage,
	toChatMessage,
} from './chat.repository';

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const GROUP = '44444444-4444-4444-8444-444444444444';

const messageRowFixture = {
	id: '33333333-3333-4333-8333-333333333333',
	sender_id: ME,
	recipient_id: THEM,
	body: 'hola',
	created_at: '2024-01-01T00:00:00.000Z',
};

function withTable() {
	const stub: ProfilesTableStub = stubProfilesTable();
	return { stub, client: stub.client as unknown as SupabaseClient };
}

/**
 * Sin red: el cliente es el stub de la cadena PostgREST. Los errores
 * reales del proveedor se cubren en mapChatError.
 */
describe('chat.repository', () => {
	beforeEach(() => {
		jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('saveMessage', () => {
		it('inserts the row and maps it to the contract', async () => {
			const { stub, client } = withTable();
			stub.single.mockResolvedValue({ data: messageRowFixture, error: null });

			const message = await saveMessage(client, ME, THEM, 'hola');

			expect(stub.insert).toHaveBeenCalledWith({
				sender_id: ME,
				recipient_id: THEM,
				body: 'hola',
			});
			expect(message).toEqual({
				id: messageRowFixture.id,
				from: ME,
				to: THEM,
				body: 'hola',
				at: '2024-01-01T00:00:00.000Z',
			});
		});

		it('throws 500 when the insert returns no row', async () => {
			const { stub, client } = withTable();
			stub.single.mockResolvedValue({ data: null, error: null });

			await expect(saveMessage(client, ME, THEM, 'hola')).rejects.toMatchObject(
				{ status: 500 },
			);
		});

		it('maps provider errors', async () => {
			const { stub, client } = withTable();
			stub.single.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(saveMessage(client, ME, THEM, 'hola')).rejects.toMatchObject(
				{ status: 503 },
			);
		});
	});

	describe('listMessages', () => {
		it('reads descending and returns ascending, so limit cuts the latest', async () => {
			const { stub, client } = withTable();
			const newer = {
				...messageRowFixture,
				created_at: '2024-01-02T00:00:00.000Z',
			};
			stub.limit.mockResolvedValue({
				data: [newer, messageRowFixture],
				error: null,
			});

			const messages = await listMessages(client, THEM, ME, { limit: 20 });

			expect(stub.from).toHaveBeenCalledWith('messages');
			expect(stub.or).toHaveBeenCalledWith(
				`and(sender_id.eq.${ME},recipient_id.eq.${THEM}),` +
					`and(sender_id.eq.${THEM},recipient_id.eq.${ME})`,
			);
			expect(stub.lt).toHaveBeenCalledWith('created_at', expect.any(String));
			expect(stub.order).toHaveBeenCalledWith('created_at', {
				ascending: false,
			});
			expect(stub.limit).toHaveBeenCalledWith(20);
			expect(messages.map((message) => message.at)).toEqual([
				'2024-01-01T00:00:00.000Z',
				'2024-01-02T00:00:00.000Z',
			]);
		});

		it('returns an empty list without rows', async () => {
			const { stub, client } = withTable();
			stub.limit.mockResolvedValue({ data: null, error: null });

			await expect(
				listMessages(client, ME, THEM, { limit: 50 }),
			).resolves.toEqual([]);
		});

		it('maps provider errors', async () => {
			const { stub, client } = withTable();
			stub.limit.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(
				listMessages(client, ME, THEM, { limit: 50 }),
			).rejects.toMatchObject({ status: 503 });
		});
	});

	describe('listGroupMessages', () => {
		const groupRowFixture = {
			id: '55555555-5555-4555-8555-555555555555',
			sender_id: ME,
			recipient_id: null,
			group_id: GROUP,
			body: 'hola a todos',
			created_at: '2024-01-01T00:00:00.000Z',
		};

		it('filters by group and returns ascending, so limit cuts the latest', async () => {
			const { stub, client } = withTable();
			const newer = {
				...groupRowFixture,
				id: '66666666-6666-4666-8666-666666666666',
				created_at: '2024-01-02T00:00:00.000Z',
			};
			stub.limit.mockResolvedValue({
				data: [newer, groupRowFixture],
				error: null,
			});

			const messages = await listGroupMessages(client, GROUP, {
				limit: 20,
			});

			expect(stub.from).toHaveBeenCalledWith('messages');
			expect(stub.eq).toHaveBeenCalledWith('group_id', GROUP);
			expect(stub.or).not.toHaveBeenCalled();
			expect(stub.lt).toHaveBeenCalledWith('created_at', expect.any(String));
			expect(stub.order).toHaveBeenCalledWith('created_at', {
				ascending: false,
			});
			expect(stub.limit).toHaveBeenCalledWith(20);
			expect(messages).toEqual([
				{
					id: groupRowFixture.id,
					from: ME,
					to: GROUP,
					body: 'hola a todos',
					at: '2024-01-01T00:00:00.000Z',
				},
				{
					id: newer.id,
					from: ME,
					to: GROUP,
					body: 'hola a todos',
					at: '2024-01-02T00:00:00.000Z',
				},
			]);
		});

		it('returns an empty list without rows', async () => {
			const { stub, client } = withTable();
			stub.limit.mockResolvedValue({ data: null, error: null });

			await expect(
				listGroupMessages(client, GROUP, { limit: 50 }),
			).resolves.toEqual([]);
		});

		it('maps provider errors', async () => {
			const { stub, client } = withTable();
			stub.limit.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(
				listGroupMessages(client, GROUP, { limit: 50 }),
			).rejects.toMatchObject({ status: 503 });
		});
	});

	describe('latestMessage', () => {
		it('returns the single latest message', async () => {
			const { stub, client } = withTable();
			stub.limit.mockResolvedValue({ data: [messageRowFixture], error: null });

			const message = await latestMessage(client, ME, THEM);

			expect(stub.limit).toHaveBeenCalledWith(1);
			expect(message).toMatchObject({ id: messageRowFixture.id });
		});

		it('returns null on an empty thread', async () => {
			const { stub, client } = withTable();
			stub.limit.mockResolvedValue({ data: [], error: null });

			await expect(latestMessage(client, ME, THEM)).resolves.toBeNull();
		});
	});

	describe('toChatMessage', () => {
		it('maps a row to the contract', () => {
			expect(toChatMessage(messageRowFixture)).toEqual({
				id: messageRowFixture.id,
				from: ME,
				to: THEM,
				body: 'hola',
				at: '2024-01-01T00:00:00.000Z',
			});
		});
	});

	describe('mapChatError', () => {
		it.each([
			[{ status: 401 }, 401],
			[{ status: 403 }, 401],
			[{ status: 429 }, 429],
			[{ status: 503 }, 503],
			[{ code: 'unexpected' }, 500],
		])('maps %p to %i', (error, status) => {
			expect(mapChatError(error, 'read').status).toBe(status);
		});

		it('hides engine details behind a generic message', () => {
			expect(mapChatError({ code: '42501' }, 'write').message).toBe(
				'Chat is unavailable',
			);
		});
	});
});
