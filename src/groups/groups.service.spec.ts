import {
	getSupabaseAdminClient,
	getSupabaseClient,
	getUserScopedClient,
} from '../supabase/supabase.client';
import {
	stubProfilesTable,
	supabaseUserFixture,
	type ProfilesTableStub,
} from '../testing/supabase.fixtures';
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
	getUserScopedClient: jest.fn(),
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

const getUser = jest.fn();
const getUserById = jest.fn();

function authUser(id: string, email: string) {
	return { ...supabaseUserFixture, id, email, user_metadata: {} };
}

/** Identidad válida + clientes stub (grupo y admin con detalle). */
function wireAll(
	users: Record<string, string> = {
		[ME]: 'ada@example.com',
		[THEM]: 'grace@example.com',
	},
) {
	const scoped = stubProfilesTable();
	const admin = stubProfilesTable();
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
	jest.mocked(getUserScopedClient).mockReturnValue(scoped.client as never);
	jest.mocked(getSupabaseAdminClient).mockReturnValue({
		...admin.client,
		auth: { admin: { getUserById } },
	} as never);
	return { scoped, admin };
}

function groupRow() {
	return {
		id: GROUP,
		name: 'Equipo',
		created_by: ME,
		created_at: '2024-01-01T00:00:00.000Z',
	};
}

/** Cambia la identidad del portador (resuelve `fetchAuthUser`). */
function actAs(userId: string) {
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: userId } },
		error: null,
	});
}

/**
 * Sin red: clientes stub con la cadena PostgREST. El proveedor Auth
 * responde detrás de `getUser` (identidad) y `getUserById` (detalle).
 */
describe('groups.service', () => {
	let scoped: ProfilesTableStub;
	let admin: ProfilesTableStub;

	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
		jest.mocked(publishGroupDeleted).mockClear();
		jest.mocked(publishMemberAdded).mockClear();
		jest.mocked(publishMemberRemoved).mockClear();
		({ scoped, admin } = wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
			[OTHER]: 'alan@example.com',
		}));
	});

	describe('createGroup', () => {
		it('201-equivalente: crea grupo, miembros y devuelve perfiles', async () => {
			scoped.single.mockResolvedValue({ data: groupRow(), error: null });

			const group = await createGroup('token', {
				name: 'Equipo',
				memberIds: [THEM, THEM, ME],
			});

			expect(scoped.insert).toHaveBeenCalledWith({
				name: 'Equipo',
				created_by: ME,
			});
			expect(admin.upsert).toHaveBeenCalledWith(
				[
					{ group_id: GROUP, user_id: ME },
					{ group_id: GROUP, user_id: THEM },
				],
				{ onConflict: 'group_id,user_id' },
			);
			expect(group).toMatchObject({
				id: GROUP,
				name: 'Equipo',
				adminId: ME,
				members: [
					expect.objectContaining({ email: 'ada@example.com' }),
					expect.objectContaining({ email: 'grace@example.com' }),
				],
			});
		});

		it('400 cuando todos los invitados son uno mismo', async () => {
			await expect(
				createGroup('token', { name: 'Solo', memberIds: [ME] }),
			).rejects.toMatchObject({ status: 400 });
			expect(scoped.insert).not.toHaveBeenCalled();
		});

		it('404 con un invitado inexistente y sin crear nada', async () => {
			const missing = '55555555-5555-5555-8555-555555555555';

			await expect(
				createGroup('token', { name: 'Equipo', memberIds: [missing] }),
			).rejects.toMatchObject({ status: 404 });
			expect(scoped.insert).not.toHaveBeenCalled();
		});
	});

	describe('listGroups', () => {
		it('devuelve cada grupo con sus miembros', async () => {
			scoped.setEqResult({ data: [{ group_id: GROUP }], error: null });
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});

			const result = await listGroups('token');

			expect(result.groups).toHaveLength(1);
			expect(result.groups[0]).toMatchObject({ id: GROUP, name: 'Equipo' });
			expect(
				result.groups[0].members.map((member) => member.email).sort(),
			).toEqual(['ada@example.com', 'grace@example.com']);
		});

		it('omite grupos que desaparecieron a mitad de lectura', async () => {
			scoped.setEqResult({ data: [{ group_id: GROUP }], error: null });
			scoped.maybeSingle.mockResolvedValue({ data: null, error: null });

			await expect(listGroups('token')).resolves.toEqual({ groups: [] });
		});
	});

	describe('addGroupMember', () => {
		it('añade y devuelve el grupo actualizado', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: OTHER }],
				error: null,
			});

			const group = await addGroupMember('token', GROUP, OTHER);

			expect(admin.upsert).toHaveBeenCalledWith(
				[{ group_id: GROUP, user_id: OTHER }],
				{ onConflict: 'group_id,user_id' },
			);
			expect(group.members.map((member) => member.id)).toContain(OTHER);
		});

		it('404 si quien pide no es miembro, sin tocar nada', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({ data: [{ user_id: OTHER }], error: null });

			await expect(addGroupMember('token', GROUP, THEM)).rejects.toMatchObject({
				status: 404,
			});
			expect(admin.upsert).not.toHaveBeenCalled();
		});

		it('avisa por el websocket de la entrada, también al que entra', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			// Antes de la invitación solo está ME: OTHER es el que entra.
			admin.setEqResult({ data: [{ user_id: ME }], error: null });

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
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: OTHER }],
				error: null,
			});

			await addGroupMember('token', GROUP, OTHER);

			expect(publishMemberAdded).not.toHaveBeenCalled();
		});

		it('404 con grupo inexistente o destino inexistente', async () => {
			scoped.maybeSingle.mockResolvedValue({ data: null, error: null });

			await expect(addGroupMember('token', GROUP, THEM)).rejects.toMatchObject({
				status: 404,
			});

			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({ data: [{ user_id: ME }], error: null });

			await expect(
				addGroupMember('token', GROUP, '55555555-5555-5555-8555-555555555555'),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	describe('getGroupHistory', () => {
		const older = {
			id: '55555555-5555-4555-8555-555555555555',
			sender_id: ME,
			recipient_id: null,
			group_id: GROUP,
			body: 'primero',
			created_at: '2024-01-01T00:00:00.000Z',
		};
		const newer = {
			...older,
			id: '66666666-6666-4666-8666-666666666666',
			body: 'segundo',
			created_at: '2024-01-02T00:00:00.000Z',
		};

		it('devuelve el historial en ascendente si soy miembro', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});
			scoped.limit.mockResolvedValue({
				data: [newer, older],
				error: null,
			});

			await expect(
				getGroupHistory('token', GROUP, { limit: 50 }),
			).resolves.toEqual({
				messages: [
					expect.objectContaining({ body: 'primero', to: GROUP }),
					expect.objectContaining({ body: 'segundo', to: GROUP }),
				],
			});
			expect(scoped.limit).toHaveBeenCalled();
		});

		it('404 si quien pide no es miembro, sin leer mensajes', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({ data: [{ user_id: OTHER }], error: null });

			await expect(
				getGroupHistory('token', GROUP, { limit: 50 }),
			).rejects.toMatchObject({ status: 404 });
			expect(scoped.limit).not.toHaveBeenCalled();
		});

		it('404 con grupo inexistente', async () => {
			scoped.maybeSingle.mockResolvedValue({ data: null, error: null });

			await expect(
				getGroupHistory('token', GROUP, { limit: 50 }),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	describe('removeGroupMember', () => {
		it('saca al miembro y deja el grupo en pie', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});
			admin.setOrResult({ data: null, error: null });

			const result = await removeGroupMember('token', GROUP, THEM);

			expect(result).toEqual({ removed: true });
			expect(admin.eq).toHaveBeenCalledWith('user_id', THEM);
			// Solo el administrador borra el grupo: aquí no se toca.
			expect(admin.eq).not.toHaveBeenCalledWith('id', GROUP);
		});

		it('el administrador que sale disuelve el grupo', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});
			admin.setOrResult({ data: null, error: null });

			await expect(removeGroupMember('token', GROUP, ME)).resolves.toEqual({
				removed: true,
			});
			expect(admin.eq).toHaveBeenCalledWith('id', GROUP);
			expect(publishGroupDeleted).toHaveBeenCalledWith({
				groupId: GROUP,
				name: 'Equipo',
				memberIds: [ME, THEM],
			});
		});

		it('no avisa de un borrado si el grupo sigue en pie', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});
			admin.setOrResult({ data: null, error: null });

			await removeGroupMember('token', GROUP, THEM);

			expect(publishGroupDeleted).not.toHaveBeenCalled();
		});

		it('avisa por el websocket de la salida, también al que se va', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});
			admin.setOrResult({ data: null, error: null });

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
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});
			admin.setOrResult({ data: null, error: null });

			await removeGroupMember('token', GROUP, ME);

			expect(publishMemberRemoved).not.toHaveBeenCalled();
			expect(publishGroupDeleted).toHaveBeenCalled();
		});

		it('403 si un miembro intenta sacar al administrador', async () => {
			actAs(THEM);
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});

			await expect(removeGroupMember('token', GROUP, ME)).rejects.toMatchObject(
				{ status: 403 },
			);
			expect(admin.remove).not.toHaveBeenCalled();
		});

		it('404 si quien pide no es miembro', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({ data: [{ user_id: OTHER }], error: null });

			await expect(
				removeGroupMember('token', GROUP, THEM),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	describe('deleteGroup', () => {
		it('el administrador borra el grupo', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});
			admin.setOrResult({ data: null, error: null });

			await expect(deleteGroup('token', GROUP)).resolves.toEqual({
				deleted: true,
			});
			expect(admin.remove).toHaveBeenCalled();
			expect(admin.eq).toHaveBeenCalledWith('id', GROUP);
		});

		it('avisa por el websocket a los miembros del grupo borrado', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});
			admin.setOrResult({ data: null, error: null });

			await deleteGroup('token', GROUP);

			expect(publishGroupDeleted).toHaveBeenCalledWith({
				groupId: GROUP,
				name: 'Equipo',
				memberIds: [ME, THEM],
			});
		});

		it('403 si soy miembro pero no el administrador', async () => {
			actAs(THEM);
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({
				data: [{ user_id: ME }, { user_id: THEM }],
				error: null,
			});

			await expect(deleteGroup('token', GROUP)).rejects.toMatchObject({
				status: 403,
			});
			expect(admin.remove).not.toHaveBeenCalled();
		});

		it('404 si no soy miembro, sin revelar si el grupo existe', async () => {
			actAs(OTHER);
			scoped.maybeSingle.mockResolvedValue({
				data: groupRow(),
				error: null,
			});
			admin.setEqResult({ data: [{ user_id: ME }], error: null });

			await expect(deleteGroup('token', GROUP)).rejects.toMatchObject({
				status: 404,
			});
			expect(admin.remove).not.toHaveBeenCalled();
		});

		it('404 si el grupo no existe', async () => {
			scoped.maybeSingle.mockResolvedValue({ data: null, error: null });

			await expect(deleteGroup('token', GROUP)).rejects.toMatchObject({
				status: 404,
			});
		});
	});
});
