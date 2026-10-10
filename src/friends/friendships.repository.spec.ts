import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '../common/logger';
import {
	stubProfilesTable,
	type ProfilesTableStub,
} from '../testing/supabase.fixtures';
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

function withClient() {
	const stub: ProfilesTableStub = stubProfilesTable();
	return { stub, client: stub.client as unknown as SupabaseClient };
}

/**
 * Sin red: el cliente es el stub de la cadena PostgREST. Los errores
 * reales del proveedor se cubren en mapFriendshipError.
 */
describe('friendships.repository', () => {
	beforeEach(() => {
		jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('listForUser', () => {
		it('queries both directions with a single or-filter', async () => {
			const { stub, client } = withClient();
			stub.setOrResult({ data: [], error: null });

			await listForUser(client, ME);

			expect(stub.from).toHaveBeenCalledWith('friendships');
			expect(stub.or).toHaveBeenCalledWith(
				`requester_id.eq.${ME},addressee_id.eq.${ME}`,
			);
		});

		it('returns rows as-is', async () => {
			const rows = [
				{
					requester_id: ME,
					addressee_id: THEM,
					status: 'accepted',
					created_at: '2024-01-01T00:00:00.000Z',
				},
			];
			const { stub, client } = withClient();
			stub.setOrResult({ data: rows, error: null });

			await expect(listForUser(client, ME)).resolves.toEqual(rows);
		});

		it('treats a null payload as an empty list', async () => {
			const { stub, client } = withClient();
			stub.setOrResult({ data: null, error: null });

			await expect(listForUser(client, ME)).resolves.toEqual([]);
		});

		it('maps provider errors', async () => {
			const { stub, client } = withClient();
			stub.setOrResult({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(listForUser(client, ME)).rejects.toMatchObject({
				status: 503,
			});
		});
	});

	describe('findBetween', () => {
		it('searches the pair in both directions', async () => {
			const { stub, client } = withClient();
			stub.maybeSingle.mockResolvedValue({ data: null, error: null });

			await expect(findBetween(client, ME, THEM)).resolves.toBeNull();
			expect(stub.or).toHaveBeenCalledWith(
				`and(requester_id.eq.${ME},addressee_id.eq.${THEM}),` +
					`and(requester_id.eq.${THEM},addressee_id.eq.${ME})`,
			);
		});

		it('maps provider errors', async () => {
			const { stub, client } = withClient();
			stub.maybeSingle.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(findBetween(client, ME, THEM)).rejects.toMatchObject({
				status: 503,
			});
		});
	});

	describe('createPending', () => {
		it('inserts the directed row', async () => {
			const row = {
				requester_id: ME,
				addressee_id: THEM,
				status: 'pending',
				created_at: '2024-01-01T00:00:00.000Z',
			};
			const { stub, client } = withClient();
			stub.single.mockResolvedValue({ data: row, error: null });

			await expect(createPending(client, ME, THEM)).resolves.toEqual(row);
			expect(stub.insert).toHaveBeenCalledWith({
				requester_id: ME,
				addressee_id: THEM,
			});
		});

		it('throws 500 when the insert returns no row', async () => {
			const { stub, client } = withClient();
			stub.single.mockResolvedValue({ data: null, error: null });

			await expect(createPending(client, ME, THEM)).rejects.toMatchObject({
				status: 500,
			});
		});

		it('maps insert errors', async () => {
			const { stub, client } = withClient();
			stub.single.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(createPending(client, ME, THEM)).rejects.toMatchObject({
				status: 503,
			});
		});

		it('throws 500 when the insert returns no row', async () => {
			const { stub, client } = withClient();
			stub.single.mockResolvedValue({ data: null, error: null });

			await expect(createPending(client, ME, THEM)).rejects.toMatchObject({
				status: 500,
			});
		});
	});

	describe('acceptAsAddressee', () => {
		it('updates only the pending directed row', async () => {
			const row = {
				requester_id: THEM,
				addressee_id: ME,
				status: 'accepted',
				created_at: '2024-01-01T00:00:00.000Z',
			};
			const { stub, client } = withClient();
			stub.single.mockResolvedValue({ data: row, error: null });

			await expect(acceptAsAddressee(client, THEM, ME)).resolves.toEqual(row);
			expect(stub.update).toHaveBeenCalledWith(
				expect.objectContaining({ status: 'accepted' }),
			);
			expect(stub.eq).toHaveBeenCalledWith('requester_id', THEM);
			expect(stub.eq).toHaveBeenCalledWith('addressee_id', ME);
			expect(stub.eq).toHaveBeenCalledWith('status', 'pending');
		});

		it('throws 500 when the accept returns no row', async () => {
			const { stub, client } = withClient();
			stub.single.mockResolvedValue({ data: null, error: null });

			await expect(acceptAsAddressee(client, THEM, ME)).rejects.toMatchObject({
				status: 500,
			});
		});

		it('maps accept errors', async () => {
			const { stub, client } = withClient();
			stub.single.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(acceptAsAddressee(client, THEM, ME)).rejects.toMatchObject({
				status: 503,
			});
		});
	});

	describe('removeBetween', () => {
		it('deletes in both directions', async () => {
			const { stub, client } = withClient();
			stub.setOrResult({ data: null, error: null });

			await expect(removeBetween(client, ME, THEM)).resolves.toBeUndefined();
			expect(stub.or).toHaveBeenCalledWith(
				`and(requester_id.eq.${ME},addressee_id.eq.${THEM}),` +
					`and(requester_id.eq.${THEM},addressee_id.eq.${ME})`,
			);
		});

		it('maps provider errors', async () => {
			const { stub, client } = withClient();
			stub.setOrResult({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(removeBetween(client, ME, THEM)).rejects.toMatchObject({
				status: 503,
			});
		});
	});

	describe('toFriendship', () => {
		it('maps a row to the contract', () => {
			expect(
				toFriendship({
					requester_id: ME,
					addressee_id: THEM,
					status: 'accepted',
					created_at: '2024-01-01T00:00:00.000Z',
				}),
			).toEqual({ status: 'accepted', createdAt: '2024-01-01T00:00:00.000Z' });
		});

		it('falls back to pending on unknown status, never a 500', () => {
			expect(
				toFriendship({
					requester_id: ME,
					addressee_id: THEM,
					status: 'blocked',
					created_at: '2024-01-01T00:00:00.000Z',
				}).status,
			).toBe('pending');
		});
	});

	describe('mapFriendshipError', () => {
		it.each([
			[{ status: 401 }, 401],
			[{ status: 403 }, 401],
			[{ status: 429 }, 429],
			[{ status: 503 }, 503],
			[{ code: 'unexpected' }, 500],
		])('maps %p to %i', (error, status) => {
			expect(mapFriendshipError(error, 'read').status).toBe(status);
		});

		it('hides engine details behind a generic message', () => {
			expect(mapFriendshipError({ code: '42501' }, 'write').message).toBe(
				'Friends are unavailable',
			);
		});
	});
});
