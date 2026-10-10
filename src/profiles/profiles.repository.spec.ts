import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '../common/logger';
import {
	profileRowFixture,
	stubProfilesTable,
	type ProfilesTableStub,
} from '../testing/supabase.fixtures';
import {
	findSettings,
	findSettingsMany,
	mapProfileError,
	saveSettings,
} from './profiles.repository';

const userId = '11111111-1111-4111-8111-111111111111';

function withTable(row: unknown) {
	const stub: ProfilesTableStub = stubProfilesTable();
	stub.maybeSingle.mockResolvedValue({ data: row, error: null });
	return stub;
}

/**
 * Sin red: el cliente es el stub de la cadena PostgREST. Los errores
 * reales del proveedor se cubren en mapProfileError.
 */
describe('profiles.repository', () => {
	beforeEach(() => {
		jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('findSettings', () => {
		it('reads the stored row through RLS scoping', async () => {
			const stub = withTable(profileRowFixture);

			const settings = await findSettings(
				stub.client as unknown as SupabaseClient,
				userId,
			);

			expect(stub.from).toHaveBeenCalledWith('profiles');
			expect(stub.eq).toHaveBeenCalledWith('user_id', userId);
			expect(settings).toEqual({
				theme: 'violet',
				avatar: { shape: 'Hex flat', eyes: 'Stars' },
			});
		});

		it('returns nulls when the account has no row yet', async () => {
			const stub = withTable(null);

			await expect(
				findSettings(stub.client as unknown as SupabaseClient, userId),
			).resolves.toEqual({ theme: null, avatar: null });
		});

		it('nulls out values outside the contract instead of failing', async () => {
			const stub = withTable({
				theme: 'infrared',
				avatar_shape: 'Octagon',
				avatar_eyes: 'Dots',
			});

			await expect(
				findSettings(stub.client as unknown as SupabaseClient, userId),
			).resolves.toEqual({ theme: null, avatar: null });
		});

		it('maps provider errors', async () => {
			const stub = withTable(null);
			stub.maybeSingle.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(
				findSettings(stub.client as unknown as SupabaseClient, userId),
			).rejects.toMatchObject({ status: 503 });
		});
	});

	describe('findSettingsMany', () => {
		it('returns an empty map without ids and without querying', async () => {
			const stub = withTable(null);

			const result = await findSettingsMany(
				stub.client as unknown as SupabaseClient,
				[],
			);

			expect(result).toEqual(new Map());
			expect(stub.from).not.toHaveBeenCalled();
		});

		it('maps rows by user_id, deduplicating the filter', async () => {
			const stub = withTable(null);
			stub.inFilter.mockResolvedValue({
				data: [
					{ user_id: 'id-1', ...profileRowFixture },
					{
						user_id: 'id-2',
						theme: null,
						avatar_shape: null,
						avatar_eyes: null,
					},
				],
				error: null,
			});

			const result = await findSettingsMany(
				stub.client as unknown as SupabaseClient,
				['id-1', 'id-2', 'id-1'],
			);

			expect(stub.inFilter).toHaveBeenCalledWith('user_id', ['id-1', 'id-2']);
			expect(result.get('id-1')).toEqual({
				theme: 'violet',
				avatar: { shape: 'Hex flat', eyes: 'Stars' },
			});
			expect(result.get('id-2')).toEqual({ theme: null, avatar: null });
			expect(result.has('id-3')).toBe(false);
		});

		it('maps provider errors', async () => {
			const stub = withTable(null);
			stub.inFilter.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(
				findSettingsMany(stub.client as unknown as SupabaseClient, ['id-1']),
			).rejects.toMatchObject({ status: 503 });
		});
	});

	describe('saveSettings', () => {
		it('upserts the merged row on user_id conflict', async () => {
			const stub = withTable(profileRowFixture);
			stub.single.mockResolvedValue({
				data: {
					theme: 'magenta',
					avatar_shape: 'Hex flat',
					avatar_eyes: 'Stars',
				},
				error: null,
			});

			const settings = await saveSettings(
				stub.client as unknown as SupabaseClient,
				userId,
				{ theme: 'magenta' },
			);

			expect(stub.upsert).toHaveBeenCalledWith(
				expect.objectContaining({
					user_id: userId,
					theme: 'magenta',
					avatar_shape: 'Hex flat',
					avatar_eyes: 'Stars',
				}),
				{ onConflict: 'user_id' },
			);
			expect(settings).toEqual({
				theme: 'magenta',
				avatar: { shape: 'Hex flat', eyes: 'Stars' },
			});
		});

		it('creates the row on first save', async () => {
			const stub = withTable(null);
			stub.single.mockResolvedValue({
				data: {
					theme: 'cyan',
					avatar_shape: null,
					avatar_eyes: null,
				},
				error: null,
			});

			const settings = await saveSettings(
				stub.client as unknown as SupabaseClient,
				userId,
				{ theme: 'cyan' },
			);

			expect(stub.upsert).toHaveBeenCalledWith(
				expect.objectContaining({ user_id: userId, theme: 'cyan' }),
				{ onConflict: 'user_id' },
			);
			expect(settings).toEqual({ theme: 'cyan', avatar: null });
		});

		it('throws 500 when the upsert returns no row', async () => {
			const stub = withTable(null);
			stub.single.mockResolvedValue({ data: null, error: null });

			await expect(
				saveSettings(stub.client as unknown as SupabaseClient, userId, {
					theme: 'cyan',
				}),
			).rejects.toMatchObject({ status: 500 });
		});

		it('maps upsert errors', async () => {
			const stub = withTable(null);
			stub.single.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(
				saveSettings(stub.client as unknown as SupabaseClient, userId, {
					theme: 'cyan',
				}),
			).rejects.toMatchObject({ status: 503 });
		});
	});

	describe('mapProfileError', () => {
		it.each([
			[{ status: 401 }, 401],
			[{ status: 403 }, 401],
			[{ status: 429 }, 429],
			[{ status: 503 }, 503],
			[{ code: 'unexpected' }, 500],
		])('maps %p to %i', (error, status) => {
			expect(mapProfileError(error, 'read').status).toBe(status);
		});

		it('hides engine details behind a generic message', () => {
			expect(mapProfileError({ code: '42501' }, 'write').message).toBe(
				'User settings are unavailable',
			);
		});
	});
});
