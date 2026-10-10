import { fetchAuthUser } from '../auth/auth.service';
import { findBetween } from '../friends/friendships.repository';
import { getUserScopedClient } from '../supabase/supabase.client';
import { getHistory } from './chat.service';

jest.mock('../auth/auth.service', () => ({
	fetchAuthUser: jest.fn(),
}));
jest.mock('../friends/friendships.repository', () => ({
	findBetween: jest.fn(),
}));
jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
	getUserScopedClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));
jest.mock('./chat.repository', () => ({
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
				requester_id: ME,
				addressee_id: THEM,
				status: 'accepted',
				created_at: '2024-01-01T00:00:00.000Z',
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
			expect(getUserScopedClient).toHaveBeenCalledWith('token');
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
				requester_id: ME,
				addressee_id: THEM,
				status: 'pending',
				created_at: '2024-01-01T00:00:00.000Z',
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
});
