import { fetchAuthUser } from '../auth/auth.service';
import { findBetween } from '../friends/friendships.repository';
import { withUserDb } from '../database/client';
import { getConversations, getHistory } from './chat.service';

jest.mock('../auth/auth.service', () => ({
	fetchAuthUser: jest.fn(),
}));
jest.mock('../friends/friendships.repository', () => ({
	findBetween: jest.fn(),
	listForUser: jest.fn(),
}));
jest.mock('../friends/friends.service', () => ({
	enrichUsers: jest.fn(),
}));
jest.mock('../database/client', () => ({
	withUserDb: jest.fn(
		(_userId: string, fn: (db: unknown) => Promise<unknown>) => fn({}),
	),
	withAdminDb: jest.fn((fn: (db: unknown) => Promise<unknown>) => fn({})),
}));
jest.mock('./chat.repository', () => ({
	latestMessage: jest.fn(),
	listMessages: jest.fn(),
	saveMessage: jest.fn(),
	mapChatError: jest.fn(),
	toChatMessage: jest.fn(),
}));

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';

describe('chat.service', () => {
	beforeEach(() => {
		jest.mocked(fetchAuthUser).mockResolvedValue({ id: ME } as never);
	});

	describe('getHistory', () => {
		it('returns the conversation between accepted friends', async () => {
			const { listMessages } = jest.requireMock('./chat.repository');
			jest.mocked(findBetween).mockResolvedValue({
				requesterId: ME,
				addresseeId: THEM,
				status: 'accepted',
				createdAt: '2024-01-01T00:00:00.000Z',
			});
			listMessages.mockResolvedValue([
				{
					id: 'm1',
					from: ME,
					to: THEM,
					body: 'hola',
					at: '2024-01-01T00:00:00.000Z',
				},
			]);

			const result = await getHistory('token', THEM, { limit: 50 });

			expect(fetchAuthUser).toHaveBeenCalledWith('token');
			// La conexión va con el id del usuario, no con el token: es
			// el id ya validado por Supabase Auth el que acaba en los
			// claims de la RLS.
			expect(withUserDb).toHaveBeenCalledWith(ME, expect.any(Function));
			expect(result).toEqual({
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

		it('throws 404 without an accepted friendship', async () => {
			jest.mocked(findBetween).mockResolvedValue({
				requesterId: ME,
				addresseeId: THEM,
				status: 'pending',
				createdAt: '2024-01-01T00:00:00.000Z',
			});

			await expect(
				getHistory('token', THEM, { limit: 50 }),
			).rejects.toMatchObject({ status: 404 });
		});

		it('throws 404 without any relationship', async () => {
			jest.mocked(findBetween).mockResolvedValue(null);

			await expect(
				getHistory('token', THEM, { limit: 50 }),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	describe('getConversations', () => {
		const THIRD = '33333333-3333-4333-8333-333333333333';

		function peer(id: string) {
			return {
				id,
				email: `${id}@example.com`,
				name: null,
				theme: null,
				avatar: null,
				createdAt: '2024-01-01T00:00:00.000Z',
				lastSignInAt: null,
			};
		}

		function row(requesterId: string, addresseeId: string, status: string) {
			return {
				requesterId,
				addresseeId,
				status,
				createdAt: '2024-01-01T00:00:00.000Z',
			};
		}

		function message(id: string, at: string) {
			return { id, from: ME, to: THEM, body: 'hola', at };
		}

		beforeEach(async () => {
			const { enrichUsers } = jest.requireMock('../friends/friends.service');
			const { latestMessage } = jest.requireMock('./chat.repository');
			const { listForUser } = jest.requireMock(
				'../friends/friendships.repository',
			);
			enrichUsers.mockImplementation((ids: string[]) =>
				Promise.resolve(ids.map((id) => peer(id))),
			);
			listForUser.mockResolvedValue([
				row(ME, THEM, 'accepted'),
				row(ME, THIRD, 'accepted'),
			]);
			latestMessage.mockImplementation((_db: unknown, a: string, b: string) =>
				Promise.resolve(
					b === THEM
						? message('m2', '2024-01-02T00:00:00.000Z')
						: message('m1', '2024-01-01T00:00:00.000Z'),
				),
			);
		});

		it('returns one row per accepted friend, most recent first', async () => {
			const result = await getConversations('token');

			expect(result).toEqual({
				conversations: [
					{
						peer: peer(THEM),
						lastMessage: message('m2', '2024-01-02T00:00:00.000Z'),
					},
					{
						peer: peer(THIRD),
						lastMessage: message('m1', '2024-01-01T00:00:00.000Z'),
					},
				],
			});
		});

		it('keeps the row with a null last message, sorted last', async () => {
			const { latestMessage } = jest.requireMock('./chat.repository');
			latestMessage.mockResolvedValue(null);

			const result = await getConversations('token');

			expect(result.conversations).toHaveLength(2);
			expect(result.conversations.every((c) => c.lastMessage === null)).toBe(
				true,
			);
		});

		it('sorts null threads after dated ones either way round', async () => {
			const { enrichUsers } = jest.requireMock('../friends/friends.service');
			const { latestMessage } = jest.requireMock('./chat.repository');
			const { listForUser } = jest.requireMock(
				'../friends/friendships.repository',
			);
			const DATED = '33333333-3333-4333-8333-333333333333';
			const EMPTY = '44444444-4444-4444-8444-444444444444';
			enrichUsers.mockImplementation((ids: string[]) =>
				Promise.resolve(ids.map((id) => peer(id))),
			);
			latestMessage.mockImplementation(
				(_db: unknown, _me: string, peerId: string) =>
					Promise.resolve(
						peerId === EMPTY ? null : message('m9', '2024-05-05T00:00:00.000Z'),
					),
			);

			// Entrante aceptada (requester distinto de mí) + saliente:
			// cubre ambas ramas del otro extremo de la fila.
			listForUser.mockResolvedValue([
				row(ME, DATED, 'accepted'),
				row(EMPTY, ME, 'accepted'),
			]);

			const result = await getConversations('token');

			expect(result.conversations.map((c) => c.peer.id)).toEqual([
				DATED,
				EMPTY,
			]);
		});

		it('keeps an already ordered pair without swapping', async () => {
			const { enrichUsers } = jest.requireMock('../friends/friends.service');
			const { latestMessage } = jest.requireMock('./chat.repository');
			const { listForUser } = jest.requireMock(
				'../friends/friendships.repository',
			);
			const DATED = '33333333-3333-4333-8333-333333333333';
			const EMPTY = '44444444-4444-4444-8444-444444444444';
			listForUser.mockResolvedValue([
				row(EMPTY, ME, 'accepted'),
				row(ME, DATED, 'accepted'),
			]);
			enrichUsers.mockImplementation((ids: string[]) =>
				Promise.resolve(ids.map((id) => peer(id))),
			);
			latestMessage.mockImplementation(
				(_db: unknown, _me: string, peerId: string) =>
					Promise.resolve(
						peerId === EMPTY ? null : message('m9', '2024-05-05T00:00:00.000Z'),
					),
			);

			const result = await getConversations('token');

			expect(result.conversations.map((c) => c.peer.id)).toEqual([
				DATED,
				EMPTY,
			]);
		});

		it('ignores non-accepted rows and returns empty without friends', async () => {
			const { listForUser } = jest.requireMock(
				'../friends/friendships.repository',
			);
			listForUser.mockResolvedValue([row(ME, THEM, 'pending')]);

			await expect(getConversations('token')).resolves.toEqual({
				conversations: [],
			});
		});
	});
});
