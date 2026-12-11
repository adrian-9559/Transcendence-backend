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

/**
 * EN: Builds an auth user fixture with the given id and email.
 * ES: Construye un usuario de Auth con el id y email dados.
 * @param id EN: User id. / ES: Identificador del usuario.
 * @param email EN: User email. / ES: Email del usuario.
 * @returns EN: Auth user object. / ES: Objeto de usuario Auth.
 */
function authUser(id: string, email: string) {
	return { ...supabaseUserFixture, id, email, user_metadata: {} };
}

/**
 * EN: Wires identity plus Auth provider with each user detail.
 * ES: Conecta identidad más proveedor Auth con el detalle de cada usuario.
 * @param users EN: Map of user id to email. / ES: Mapa de id a email.
 * @returns EN: Nothing. / ES: Nada.
 */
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
	getUserById.mockImplementation(
		/**
		 * EN: Resolves one user id into its auth fixture or an error.
		 * ES: Resuelve un id en su fixture de Auth o un error.
		 * @param id EN: User id to resolve. / ES: Identificador a resolver.
		 * @returns EN: Auth result promise. / ES: Promesa con resultado Auth.
		 */
		(id: string) => {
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
		},
	);
	jest.mocked(getSupabaseClient).mockReturnValue({
		auth: { getUser },
	} as never);
	jest.mocked(getSupabaseAdminClient).mockReturnValue({
		auth: { admin: { getUserById } },
	} as never);
}

/**
 * EN: Switches the bearer identity resolved by fetchAuthUser.
 * ES: Cambia la identidad del portador que resuelve fetchAuthUser.
 * @param userId EN: Id of the user to act as. / ES: Identificador del usuario a suplantar.
 * @returns EN: Nothing. / ES: Nada.
 */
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
/**
 * EN: Suites the groups service with PGlite and mocked Auth.
 * ES: Suite del servicio de grupos con PGlite y Auth simulado.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('groups.service', () => {
	let testDb: TestDatabase;

	/**
	 * EN: Creates the test database with auth users once.
	 * ES: Crea la base de datos de test con usuarios una vez.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ME);
		await createAuthUser(testDb.sql, THEM);
		await createAuthUser(testDb.sql, OTHER);
		useTestDatabase(testDb);
	});

	/**
	 * EN: Closes the test database.
	 * ES: Cierra la base de datos de test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterAll(async () => {
		await closeTestDatabase();
		await testDb.close();
	});

	/**
	 * EN: Resets mocks, wires Auth and cleans group tables.
	 * ES: Reinicia dobles, conecta Auth y limpia tablas de grupos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Seeds the group with its members as if they existed.
	 * ES: Inserta el grupo y sus miembros como si ya existieran.
	 * @param members EN: Member ids to seed. / ES: Identificadores a insertar.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	async function seedGroup(members: string[] = [ME, THEM]): Promise<void> {
		await testDb.sql`insert into groups (id, name, created_by, created_at)
			values (${GROUP}, 'Equipo', ${ME}, '2024-01-01T00:00:00Z')`;
		for (const member of members) {
			await testDb.sql`insert into group_members (group_id, user_id)
				values (${GROUP}, ${member})`;
		}
	}

	/**
	 * EN: Suites createGroup.
	 * ES: Suite de createGroup.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('createGroup', () => {
		/**
		 * EN: Creates the group with members and profiles.
		 * ES: Crea el grupo con miembros y perfiles.
		 * @returns EN: Nothing. / ES: Nada.
		 */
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

		/**
		 * EN: Rejects 400 when every guest is yourself.
		 * ES: Rechaza 400 cuando todo invitado es uno mismo.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('400 cuando todos los invitados son uno mismo', async () => {
			await expect(
				createGroup('token', { name: 'Solo', memberIds: [ME] }),
			).rejects.toMatchObject({ status: 400 });
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(0);
		});

		/**
		 * EN: Returns 404 with a missing guest without creating anything.
		 * ES: Devuelve 404 con invitado inexistente sin crear nada.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('404 con un invitado inexistente y sin crear nada', async () => {
			await expect(
				createGroup('token', { name: 'Equipo', memberIds: [MISSING] }),
			).rejects.toMatchObject({ status: 404 });
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(0);
		});
	});

	/**
	 * EN: Suites listGroups.
	 * ES: Suite de listGroups.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('listGroups', () => {
		/**
		 * EN: Returns each group with its members.
		 * ES: Devuelve cada grupo con sus miembros.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('devuelve cada grupo con sus miembros', async () => {
			await seedGroup();

			const result = await listGroups('token');

			expect(result.groups).toHaveLength(1);
			expect(result.groups[0]).toMatchObject({ id: GROUP, name: 'Equipo' });
			expect(
				result.groups[0].members.map((member) => member.email).sort(),
			).toEqual(['ada@example.com', 'grace@example.com']);
		});

		/**
		 * EN: Omits groups where you are not a member.
		 * ES: Omite grupos de los que no soy miembro.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('omite los grupos de los que no soy miembro (RLS)', async () => {
			await testDb.sql`insert into groups (id, name, created_by, created_at)
				values (${GROUP}, 'Equipo', ${OTHER}, '2024-01-01T00:00:00Z')`;
			await testDb.sql`insert into group_members (group_id, user_id)
				values (${GROUP}, ${OTHER})`;

			await expect(listGroups('token')).resolves.toEqual({ groups: [] });
		});
	});

	/**
	 * EN: Suites addGroupMember.
	 * ES: Suite de addGroupMember.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('addGroupMember', () => {
		/**
		 * EN: Adds and returns the updated group.
		 * ES: Añade y devuelve el grupo actualizado.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('añade y devuelve el grupo actualizado', async () => {
			await seedGroup([ME]);

			const group = await addGroupMember('token', GROUP, OTHER);

			expect(group.members.map((member) => member.id)).toContain(OTHER);
		});

		/**
		 * EN: Returns 404 when the requester is not a member.
		 * ES: Devuelve 404 si quien pide no es miembro.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('404 si quien pide no es miembro, sin tocar nada', async () => {
			await seedGroup([OTHER]);

			await expect(addGroupMember('token', GROUP, THEM)).rejects.toMatchObject({
				status: 404,
			});
			const members = await testDb.sql`select 1 from group_members`;
			expect(members).toHaveLength(1);
		});

		/**
		 * EN: Announces entry to old members and the newcomer.
		 * ES: Avisa la entrada a los anteriores y al que entra.
		 * @returns EN: Nothing. / ES: Nada.
		 */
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

		/**
		 * EN: Stays silent when the user was already a member.
		 * ES: No avisa si el usuario ya era miembro.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('no avisa si el usuario ya era miembro (invitación idempotente)', async () => {
			await seedGroup([ME, OTHER]);

			await addGroupMember('token', GROUP, OTHER);

			expect(publishMemberAdded).not.toHaveBeenCalled();
		});

		/**
		 * EN: Returns 404 with missing group or target.
		 * ES: Devuelve 404 con grupo o destino inexistente.
		 * @returns EN: Nothing. / ES: Nada.
		 */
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

	/**
	 * EN: Suites getGroupHistory.
	 * ES: Suite de getGroupHistory.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('getGroupHistory', () => {
		const OLDER = '55555555-5555-4555-8555-555555555555';
		const NEWER = '66666666-6666-4666-8666-666666666666';

		/**
		 * EN: Seeds two group messages as history.
		 * ES: Inserta dos mensajes como historial.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async function seedMessages(): Promise<void> {
			await testDb.sql`insert into messages
				(id, sender_id, group_id, body, created_at) values
				(${OLDER}, ${ME}, ${GROUP}, 'primero', '2024-01-01T00:00:00Z'),
				(${NEWER}, ${ME}, ${GROUP}, 'segundo', '2024-01-02T00:00:00Z')`;
		}

		/**
		 * EN: Returns history in ascending order for members.
		 * ES: Devuelve el historial en ascendente si soy miembro.
		 * @returns EN: Nothing. / ES: Nada.
		 */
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

		/**
		 * EN: Returns 404 for non-members without reading messages.
		 * ES: Devuelve 404 si no es miembro sin leer mensajes.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('404 si quien pide no es miembro, sin leer mensajes', async () => {
			await seedGroup([OTHER]);
			await seedMessages();

			await expect(
				getGroupHistory('token', GROUP, { limit: 50 }),
			).rejects.toMatchObject({ status: 404 });
		});

		/**
		 * EN: Returns 404 with a missing group.
		 * ES: Devuelve 404 con grupo inexistente.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('404 con grupo inexistente', async () => {
			await expect(
				getGroupHistory('token', GROUP, { limit: 50 }),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	/**
	 * EN: Suites removeGroupMember.
	 * ES: Suite de removeGroupMember.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('removeGroupMember', () => {
		/**
		 * EN: Removes the member and keeps the group standing.
		 * ES: Saca al miembro y deja el grupo en pie.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('saca al miembro y deja el grupo en pie', async () => {
			await seedGroup();

			const result = await removeGroupMember('token', GROUP, THEM);

			expect(result).toEqual({ removed: true });
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(1);
		});

		/**
		 * EN: Dissolves the group when the admin leaves.
		 * ES: Disuelve el grupo cuando sale el admin.
		 * @returns EN: Nothing. / ES: Nada.
		 */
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

		/**
		 * EN: Stays silent about deletion while the group stands.
		 * ES: No avisa de borrado si el grupo sigue en pie.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('no avisa de un borrado si el grupo sigue en pie', async () => {
			await seedGroup();

			await removeGroupMember('token', GROUP, THEM);

			expect(publishGroupDeleted).not.toHaveBeenCalled();
		});

		/**
		 * EN: Announces the exit to stayers and the leaver.
		 * ES: Avisa la salida a los que quedan y al que se va.
		 * @returns EN: Nothing. / ES: Nada.
		 */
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

		/**
		 * EN: Announces dissolution, not an exit, when the admin leaves.
		 * ES: Avisa disolución, no salida, cuando se va el admin.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('avisa de la disolución, no de una salida, cuando se va el admin', async () => {
			await seedGroup();

			await removeGroupMember('token', GROUP, ME);

			expect(publishMemberRemoved).not.toHaveBeenCalled();
			expect(publishGroupDeleted).toHaveBeenCalled();
		});

		/**
		 * EN: Returns 403 when a member tries to remove the admin.
		 * ES: Devuelve 403 si un miembro intenta sacar al admin.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('403 si un miembro intenta sacar al administrador', async () => {
			actAs(THEM);
			await seedGroup();

			await expect(removeGroupMember('token', GROUP, ME)).rejects.toMatchObject(
				{ status: 403 },
			);
			const members = await testDb.sql`select 1 from group_members`;
			expect(members).toHaveLength(2);
		});

		/**
		 * EN: Returns 404 when the requester is not a member.
		 * ES: Devuelve 404 si quien pide no es miembro.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('404 si quien pide no es miembro', async () => {
			await seedGroup([OTHER]);

			await expect(
				removeGroupMember('token', GROUP, THEM),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	/**
	 * EN: Suites deleteGroup.
	 * ES: Suite de deleteGroup.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('deleteGroup', () => {
		/**
		 * EN: Deletes the group as admin.
		 * ES: Borra el grupo como admin.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('el administrador borra el grupo', async () => {
			await seedGroup();

			await expect(deleteGroup('token', GROUP)).resolves.toEqual({
				deleted: true,
			});
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(0);
		});

		/**
		 * EN: Announces deletion to the deleted group members.
		 * ES: Avisa el borrado a los miembros del grupo borrado.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('avisa por el websocket a los miembros del grupo borrado', async () => {
			await seedGroup();

			await deleteGroup('token', GROUP);

			expect(publishGroupDeleted).toHaveBeenCalledWith({
				groupId: GROUP,
				name: 'Equipo',
				memberIds: [ME, THEM],
			});
		});

		/**
		 * EN: Returns 403 for non-admin members.
		 * ES: Devuelve 403 si es miembro pero no admin.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('403 si soy miembro pero no el administrador', async () => {
			actAs(THEM);
			await seedGroup();

			await expect(deleteGroup('token', GROUP)).rejects.toMatchObject({
				status: 403,
			});
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(1);
		});

		/**
		 * EN: Returns 404 for non-members without revealing the group.
		 * ES: Devuelve 404 si no soy miembro sin revelar el grupo.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('404 si no soy miembro, sin revelar si el grupo existe', async () => {
			actAs(OTHER);
			await seedGroup([ME]);

			await expect(deleteGroup('token', GROUP)).rejects.toMatchObject({
				status: 404,
			});
			const groups = await testDb.sql`select 1 from groups`;
			expect(groups).toHaveLength(1);
		});

		/**
		 * EN: Returns 404 when the group does not exist.
		 * ES: Devuelve 404 si el grupo no existe.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('404 si el grupo no existe', async () => {
			await expect(deleteGroup('token', GROUP)).rejects.toMatchObject({
				status: 404,
			});
		});
	});
});
