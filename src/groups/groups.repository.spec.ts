import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '../common/logger';
import {
	stubProfilesTable,
	type ProfilesTableStub,
} from '../testing/supabase.fixtures';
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

const GROUP = '44444444-4444-4444-8444-444444444444';
const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';

const groupRowFixture = {
	id: GROUP,
	name: 'Equipo',
	created_by: ME,
	created_at: '2024-01-01T00:00:00.000Z',
};

function withTable() {
	const stub: ProfilesTableStub = stubProfilesTable();
	return { stub, client: stub.client as unknown as SupabaseClient };
}

/**
 * Sin red: el cliente es el stub de la cadena PostgREST. Los errores
 * reales del proveedor se cubren en mapGroupError.
 */
describe('groups.repository', () => {
	beforeEach(() => {
		jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('createGroupRow', () => {
		it('inserts the group with the creator', async () => {
			const { stub, client } = withTable();
			stub.single.mockResolvedValue({ data: groupRowFixture, error: null });

			const row = await createGroupRow(client, 'Equipo', ME);

			expect(stub.insert).toHaveBeenCalledWith({
				name: 'Equipo',
				created_by: ME,
			});
			expect(row).toEqual(groupRowFixture);
		});

		it('throws 500 when the insert returns no row', async () => {
			const { stub, client } = withTable();
			stub.single.mockResolvedValue({ data: null, error: null });

			await expect(createGroupRow(client, 'Equipo', ME)).rejects.toMatchObject({
				status: 500,
			});
		});

		it('maps provider errors', async () => {
			const { stub, client } = withTable();
			stub.single.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(createGroupRow(client, 'Equipo', ME)).rejects.toMatchObject({
				status: 503,
			});
		});
	});

	describe('listMyGroupIds', () => {
		it('returns the group ids of the member rows', async () => {
			const { stub, client } = withTable();
			stub.setEqResult({
				data: [{ group_id: GROUP }, { group_id: 'other' }],
				error: null,
			});

			const ids = await listMyGroupIds(client, ME);

			expect(stub.from).toHaveBeenCalledWith('group_members');
			expect(stub.eq).toHaveBeenCalledWith('user_id', ME);
			expect(ids).toEqual([GROUP, 'other']);
		});

		it('returns an empty list without rows', async () => {
			const { stub, client } = withTable();
			stub.setEqResult({ data: null, error: null });

			await expect(listMyGroupIds(client, ME)).resolves.toEqual([]);
		});

		it('maps provider errors', async () => {
			const { stub, client } = withTable();
			stub.setEqResult({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(listMyGroupIds(client, ME)).rejects.toMatchObject({
				status: 503,
			});
		});
	});

	describe('getGroupRow', () => {
		it('returns the row or null', async () => {
			const { stub, client } = withTable();
			stub.maybeSingle.mockResolvedValue({
				data: groupRowFixture,
				error: null,
			});

			await expect(getGroupRow(client, GROUP)).resolves.toEqual(
				groupRowFixture,
			);
			expect(stub.eq).toHaveBeenCalledWith('id', GROUP);
		});

		it('resolves null without a row', async () => {
			const { stub, client } = withTable();
			stub.maybeSingle.mockResolvedValue({ data: null, error: null });

			await expect(getGroupRow(client, GROUP)).resolves.toBeNull();
		});
	});

	describe('isGroupMember', () => {
		it('is true with a membership row', async () => {
			const { stub, client } = withTable();
			stub.maybeSingle.mockResolvedValue({
				data: { group_id: GROUP },
				error: null,
			});

			await expect(isGroupMember(client, GROUP, ME)).resolves.toBe(true);
		});

		it('is false without a row', async () => {
			const { stub, client } = withTable();
			stub.maybeSingle.mockResolvedValue({ data: null, error: null });

			await expect(isGroupMember(client, GROUP, ME)).resolves.toBe(false);
		});
	});

	describe('listMembers', () => {
		it('returns the member ids', async () => {
			const { stub, client } = withTable();
			stub.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});

			await expect(listMembers(client, GROUP)).resolves.toEqual([ME, THEM]);
		});
	});

	describe('addMembers', () => {
		it('upserts on the pair key', async () => {
			const { stub, client } = withTable();
			stub.upsert.mockResolvedValue({ data: null, error: null });

			await addMembers(client, GROUP, [ME, THEM]);

			expect(stub.upsert).toHaveBeenCalledWith(
				[
					{ group_id: GROUP, user_id: ME },
					{ group_id: GROUP, user_id: THEM },
				],
				{ onConflict: 'group_id,user_id' },
			);
		});

		it('maps provider errors', async () => {
			const { stub, client } = withTable();
			stub.upsert.mockResolvedValue({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(addMembers(client, GROUP, [ME])).rejects.toMatchObject({
				status: 503,
			});
		});
	});

	describe('removeMember', () => {
		it('deletes the pair row', async () => {
			const { stub, client } = withTable();
			stub.setOrResult({ data: null, error: null });

			await removeMember(client, GROUP, THEM);

			expect(stub.remove).toHaveBeenCalled();
			expect(stub.eq).toHaveBeenCalledWith('group_id', GROUP);
			expect(stub.eq).toHaveBeenCalledWith('user_id', THEM);
		});

		it('maps provider errors', async () => {
			const { stub, client } = withTable();
			stub.setEqResult({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(removeMember(client, GROUP, THEM)).rejects.toMatchObject({
				status: 503,
			});
		});
	});

	describe('deleteGroup', () => {
		it('deletes by id', async () => {
			const { stub, client } = withTable();
			stub.setEqResult({ data: null, error: null });

			await deleteGroup(client, GROUP);

			expect(stub.remove).toHaveBeenCalled();
			expect(stub.eq).toHaveBeenCalledWith('id', GROUP);
		});

		it('maps provider errors', async () => {
			const { stub, client } = withTable();
			stub.setEqResult({
				data: null,
				error: { code: 'unexpected', status: 500 },
			});

			await expect(deleteGroup(client, GROUP)).rejects.toMatchObject({
				status: 503,
			});
		});
	});

	describe('mapGroupError', () => {
		it.each([
			[{ status: 401 }, 401],
			[{ status: 403 }, 401],
			[{ status: 429 }, 429],
			[{ status: 503 }, 503],
			[{ code: 'unexpected' }, 500],
		])('maps %p to %i', (error, status) => {
			expect(mapGroupError(error, 'read').status).toBe(status);
		});

		it('hides engine details behind a generic message', () => {
			expect(mapGroupError({ code: '42501' }, 'write').message).toBe(
				'Groups are unavailable',
			);
		});
	});
});
