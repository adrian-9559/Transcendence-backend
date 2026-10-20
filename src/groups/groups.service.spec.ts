import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import { supabaseUserFixture } from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';
import {
	addGroupMember,
	createGroup,
	deleteGroup,
	getGroupHistory,
	listGroups,
	removeGroupMember,
} from './groups.service';
import {
	publishGroupDeleted,
	publishMemberAdded,
	publishMemberRemoved,
} from '../chat/chat.events';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

jest.mock('../chat/chat.events', () => ({
	publishGroupDeleted: jest.fn(),
	publishMemberAdded: jest.fn(),
	publishMemberRemoved: jest.fn(),
}));

jest.mock('../common/logger', () => ({
	logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const GROUP = '44444444-4444-4444-8444-444444444444';
const MISSING = '55555555-5555-5555-8555-555555555555';

const getUser = jest.fn();
const getUserById = jest.fn();

function authUser(id: string, email: string) {
	return { ...supabaseUserFixture, id, email, user_metadata: {} };
}

/** Identidad válida + proveedor Auth con el detalle de cada usuario. */
function wireAll(
	users: Record<string, string> = {
		[ME]: 'ada@example.com',
		[THEM]: 'grace@example.com',
	},
) {
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: ME } },
		error: null,
	});
	getUserById.mockImplementation((id: string) => {
		const email = users[id];
		if (email === undefined) {
			return Promise.resolve({
				data: { user: null },
				error: { message: 'no' },
			});
		}
		return Promise.resolve({
			data: { user: authUser(id, email) },
			error: null,
		});
	});
	jest.mocked(getSupabaseClient).mockReturnValue({
		auth: { getUser },
	} as never);
	jest.mocked(getSupabaseAdminClient).mockReturnValue({
		auth: { admin: { getUserById } },
	} as never);
}

/** Cambia la identidad del portador (resuelve `fetchAuthUser`). */
function actAs(userId: string) {
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: userId } },
		error: null,
	});
}

/**
 * Sin red: la base de datos es **PGlite** (Postgres de verdad, con la
 * RLS de producción) y el proveedor Auth responde detrás de `getUser`
 * (identidad) y `getUserById` (detalle).
 */
describe('groups.service', () => {
	let testDb: TestDatabase;

	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ME);
		await createAuthUser(testDb.sql, THEM);
		await createAuthUser(testDb.sql, OTHER);
		useTestDatabase(testDb);
	});

	afterAll(async () => {
		await closeTestDatabase();
		await testDb.close();
	});

	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		jest.mocked(publishGroupDeleted).mockClear();
		jest.mocked(publishMemberAdded).mockClear();
		jest.mocked(publishMemberRemoved).mockClear();
		wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
			[OTHER]: 'alan@example.com',
		});
		await testDb.sql`delete from group_members`;
		await testDb.sql`delete from groups`;
		await testDb.sql`delete from messages`;
	});

	/** Crea el grupo y sus miembros, como si ya existieran. */
	async function seedGroup(members: string[] = [ME, THEM]): Promise<void> {
		await testDb.sql`insert into groups (id, name, created_by, created_at)
			values (${GROUP}, 'Equipo', ${ME}, '2024-01-01T00:00:00Z')`;
		for (const member of members) {
			await testDb.sql`insert into group_members (group_id, user_id)
				values (${GROUP}, ${member})`;
		}
	}

	describe('createGroup', () => {
		it('crea grupo, miembros y devuelve perfiles', async () => {
			const group = await createGroup('token', {
				name: 'Equipo',
				memberIds: [THEM, THEM, ME],
			});

			expect(group).toMatchObject({
				name: 'Equipo',
				adminId: ME,
				members: [
					expect.objectContaining({ email: 'ada@example.com' }),
					expect.objectContaining({ email: 'grace@example.com' }),
				],
			});
			const members = await testDb.sql<{ user_id: string }[]>`
				select user_id from group_members where group_id = ${group.id}
			`;
			expect(members.map((m) => m.user_id).sort()).toEqual([ME, THEM].sort());
		});

		it('400 cuando todos los invitados son uno mismo', async () => {
			await expect(
				createGroup('token', { name: 'Solo', memberIds: [ME] }),
			).rejects.toMatchObject({ status: 400 });
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(0);
		});

		it('404 con un invitado inexistente y sin crear nada', async () => {
			await expect(
				createGroup('token', { name: 'Equipo', memberIds: [MISSING] }),
			).rejects.toMatchObject({ status: 404 });
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(0);
		});
	});

	describe('listGroups', () => {
		it('devuelve cada grupo con sus miembros', async () => {
			await seedGroup();

			const result = await listGroups('token');

			expect(result.groups).toHaveLength(1);
			expect(result.groups[0]).toMatchObject({ id: GROUP, name: 'Equipo' });
			expect(
				result.groups[0].members.map((member) => member.email).sort(),
			).toEqual(['ada@example.com', 'grace@example.com']);
		});

		it('omite los grupos de los que no soy miembro (RLS)', async () => {
			// El grupo existe y OTHER es miembro: la RLS lo esconde de
			// quien no participa.
			await testDb.sql`insert into groups (id, name, created_by, created_at)
				values (${GROUP}, 'Equipo', ${OTHER}, '2024-01-01T00:00:00Z')`;
			await testDb.sql`insert into group_members (group_id, user_id)
				values (${GROUP}, ${OTHER})`;

			await expect(listGroups('token')).resolves.toEqual({ groups: [] });
		});
	});

	describe('addGroupMember', () => {
		it('añade y devuelve el grupo actualizado', async () => {
			await seedGroup([ME]);

			const group = await addGroupMember('token', GROUP, OTHER);

			expect(group.members.map((member) => member.id)).toContain(OTHER);
		});

		it('404 si quien pide no es miembro, sin tocar nada', async () => {
			await seedGroup([OTHER]);

			await expect(addGroupMember('token', GROUP, THEM)).rejects.toMatchObject({
				status: 404,
			});
			const members = await testDb.sql`select 1 from group_members`;
			expect(members).toHaveLength(1);
		});

		it('avisa por el websocket de la entrada, también al que entra', async () => {
			await seedGroup([ME]);

			await addGroupMember('token', GROUP, OTHER);

			expect(publishMemberAdded).toHaveBeenCalledWith({
				groupId: GROUP,
				name: 'Equipo',
				userId: OTHER,
				addedBy: ME,
				memberIds: [ME, OTHER],
			});
		});

		it('no avisa si el usuario ya era miembro (invitación idempotente)', async () => {
			await seedGroup([ME, OTHER]);

			await addGroupMember('token', GROUP, OTHER);

			expect(publishMemberAdded).not.toHaveBeenCalled();
		});

		it('404 con grupo inexistente o destino inexistente', async () => {
			await expect(addGroupMember('token', GROUP, THEM)).rejects.toMatchObject({
				status: 404,
			});

			await seedGroup([ME]);

			await expect(
				addGroupMember('token', GROUP, MISSING),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	describe('getGroupHistory', () => {
		const OLDER = '55555555-5555-4555-8555-555555555555';
		const NEWER = '66666666-6666-4666-8666-666666666666';

		async function seedMessages(): Promise<void> {
			await testDb.sql`insert into messages
				(id, sender_id, group_id, body, created_at) values
				(${OLDER}, ${ME}, ${GROUP}, 'primero', '2024-01-01T00:00:00Z'),
				(${NEWER}, ${ME}, ${GROUP}, 'segundo', '2024-01-02T00:00:00Z')`;
		}

		it('devuelve el historial en ascendente si soy miembro', async () => {
			await seedGroup();
			await seedMessages();

			await expect(
				getGroupHistory('token', GROUP, { limit: 50 }),
			).resolves.toEqual({
				messages: [
					expect.objectContaining({ body: 'primero', to: GROUP }),
					expect.objectContaining({ body: 'segundo', to: GROUP }),
				],
			});
		});

		it('404 si quien pide no es miembro, sin leer mensajes', async () => {
			await seedGroup([OTHER]);
			await seedMessages();

			await expect(
				getGroupHistory('token', GROUP, { limit: 50 }),
			).rejects.toMatchObject({ status: 404 });
		});

		it('404 con grupo inexistente', async () => {
			await expect(
				getGroupHistory('token', GROUP, { limit: 50 }),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	describe('removeGroupMember', () => {
		it('saca al miembro y deja el grupo en pie', async () => {
			await seedGroup();

			const result = await removeGroupMember('token', GROUP, THEM);

			expect(result).toEqual({ removed: true });
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(1);
		});

		it('el administrador que sale disuelve el grupo', async () => {
			await seedGroup();

			await expect(removeGroupMember('token', GROUP, ME)).resolves.toEqual({
				removed: true,
			});
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(0);
			expect(publishGroupDeleted).toHaveBeenCalledWith({
				groupId: GROUP,
				name: 'Equipo',
				memberIds: [ME, THEM],
			});
		});

		it('no avisa de un borrado si el grupo sigue en pie', async () => {
			await seedGroup();

			await removeGroupMember('token', GROUP, THEM);

			expect(publishGroupDeleted).not.toHaveBeenCalled();
		});

		it('avisa por el websocket de la salida, también al que se va', async () => {
			await seedGroup();

			await removeGroupMember('token', GROUP, THEM);

			expect(publishMemberRemoved).toHaveBeenCalledWith({
				groupId: GROUP,
				name: 'Equipo',
				userId: THEM,
				removedBy: ME,
				memberIds: [ME, THEM],
			});
			expect(publishGroupDeleted).not.toHaveBeenCalled();
		});

		it('avisa de la disolución, no de una salida, cuando se va el admin', async () => {
			await seedGroup();

			await removeGroupMember('token', GROUP, ME);

			expect(publishMemberRemoved).not.toHaveBeenCalled();
			expect(publishGroupDeleted).toHaveBeenCalled();
		});

		it('403 si un miembro intenta sacar al administrador', async () => {
			actAs(THEM);
			await seedGroup();

			await expect(removeGroupMember('token', GROUP, ME)).rejects.toMatchObject(
				{ status: 403 },
			);
			const members = await testDb.sql`select 1 from group_members`;
			expect(members).toHaveLength(2);
		});

		it('404 si quien pide no es miembro', async () => {
			await seedGroup([OTHER]);

			await expect(
				removeGroupMember('token', GROUP, THEM),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	describe('deleteGroup', () => {
		it('el administrador borra el grupo', async () => {
			await seedGroup();

			await expect(deleteGroup('token', GROUP)).resolves.toEqual({
				deleted: true,
			});
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(0);
		});

		it('avisa por el websocket a los miembros del grupo borrado', async () => {
			await seedGroup();

			await deleteGroup('token', GROUP);

			expect(publishGroupDeleted).toHaveBeenCalledWith({
				groupId: GROUP,
				name: 'Equipo',
				memberIds: [ME, THEM],
			});
		});

		it('403 si soy miembro pero no el administrador', async () => {
			actAs(THEM);
			await seedGroup();

			await expect(deleteGroup('token', GROUP)).rejects.toMatchObject({
				status: 403,
			});
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(1);
		});

		it('404 si no soy miembro, sin revelar si el grupo existe', async () => {
			actAs(OTHER);
			await seedGroup([ME]);

			await expect(deleteGroup('token', GROUP)).rejects.toMatchObject({
				status: 404,
			});
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(1);
		});

		it('404 si el grupo no existe', async () => {
			await expect(deleteGroup('token', GROUP)).rejects.toMatchObject({
				status: 404,
			});
		});
	});
});
