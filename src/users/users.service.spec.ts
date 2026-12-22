import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import { supabaseUserFixture } from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';
import { searchUsers } from './users.service';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

jest.mock('../common/logger', () => ({
	logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

const getUser = jest.fn();
const listUsers = jest.fn();

/**
 * EN: Builds an auth user fixture with the given identity.
 * ES: Construye un usuario de auth de prueba con la identidad dada.
 * @param id EN: User id. / ES: Id de usuario.
 * @param email EN: User email. / ES: Correo del usuario.
 * @param name EN: Display name or null for no metadata. / ES: Nombre visible o null sin metadatos.
 * @returns EN: Auth user fixture. / ES: Usuario de auth de prueba.
 */
function authUser(id: string, email: string, name: string | null = null) {
	return {
		...supabaseUserFixture,
		id,
		email,
		user_metadata: name === null ? {} : { name },
	};
}

/**
 * EN: Wires mocked auth and directory listing for the given users.
 * ES: Conecta los dobles de auth y listado de directorio para esos usuarios.
 * @param users EN: Directory entries to list. / ES: Entradas de directorio a listar.
 * @returns EN: Nothing. / ES: Nada.
 */
function wireDirectory(
	users: { id: string; email: string; name: string | null }[],
) {
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: ME } },
		error: null,
	});
	listUsers.mockResolvedValue({
		data: {
			users: users.map((user) => authUser(user.id, user.email, user.name)),
		},
		error: null,
	});
	jest.mocked(getSupabaseClient).mockReturnValue({
		auth: { getUser },
	} as never);
	jest.mocked(getSupabaseAdminClient).mockReturnValue({
		auth: { admin: { listUsers } },
	} as never);
}

describe('users.service', () => {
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
		listUsers.mockReset();
		await testDb.sql`delete from profiles`;
	});

	describe('searchUsers', () => {
		it('matches by name or email, case-insensitive, without self', async () => {
			wireDirectory([
				{ id: ME, email: 'ada@example.com', name: 'Ada Lovelace' },
				{ id: THEM, email: 'grace@example.com', name: 'Grace Hopper' },
				{ id: OTHER, email: 'alan@example.com', name: 'Alan Turing' },
			]);

			const byName = await searchUsers('token', { search: 'GRACE', limit: 20 });
			expect(byName.users.map((user) => user.email)).toEqual([
				'grace@example.com',
			]);

			const byEmail = await searchUsers('token', {
				search: 'alan@exam',
				limit: 20,
			});
			expect(byEmail.users.map((user) => user.email)).toEqual([
				'alan@example.com',
			]);
		});

		it('matches by the visible profile name when it differs from auth metadata', async () => {
			// El nombre que se ve en las listas es profiles.name, que
			// puede ser otro distinto del de Auth tras editar el
			// perfil: buscar por él tiene que encontrar al usuario
			// (es como se vuelve a buscar a un amigo borrado).
			await testDb.sql`insert into profiles (user_id, name)
				values (${THEM}, 'irene')`;
			wireDirectory([
				{ id: ME, email: 'ada@example.com', name: 'Ada Lovelace' },
				{ id: THEM, email: 'grace@example.com', name: 'Grace Hopper' },
			]);

			const byProfileName = await searchUsers('token', {
				search: 'irene',
				limit: 20,
			});
			expect(byProfileName.users.map((user) => user.email)).toEqual([
				'grace@example.com',
			]);
			expect(byProfileName.users[0]).toMatchObject({ name: 'irene' });

			// Y el de Auth sigue funcionando.
			const byMetadataName = await searchUsers('token', {
				search: 'hopper',
				limit: 20,
			});
			expect(byMetadataName.users.map((user) => user.email)).toEqual([
				'grace@example.com',
			]);
		});

		it('pages past the first directory page until the limit is met', async () => {
			// La primera página no trae coincidencias y la segunda sí:
			// la búsqueda no se puede quedar en la primera.
			getUser.mockResolvedValue({
				data: { user: { ...supabaseUserFixture, id: ME } },
				error: null,
			});
			listUsers
				.mockResolvedValueOnce({
					data: {
						users: Array.from({ length: 100 }, (_, i) => ({
							...supabaseUserFixture,
							id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
							email: `user${i}@example.com`,
							user_metadata: { name: `User ${i}` },
						})),
					},
					error: null,
				})
				.mockResolvedValueOnce({
					data: {
						users: [
							authUser(THEM, 'grace@example.com', 'Grace Hopper'),
						],
					},
					error: null,
				});
			jest.mocked(getSupabaseClient).mockReturnValue({
				auth: { getUser },
			} as never);
			jest.mocked(getSupabaseAdminClient).mockReturnValue({
				auth: { admin: { listUsers } },
			} as never);

			const result = await searchUsers('token', {
				search: 'grace',
				limit: 20,
			});

			expect(listUsers).toHaveBeenCalledTimes(2);
			expect(result.users.map((user) => user.email)).toEqual([
				'grace@example.com',
			]);
		});

		it('caps at limit (input already validated upstream)', async () => {
			wireDirectory([
				{ id: THEM, email: 'grace@example.com', name: 'Grace' },
				{ id: OTHER, email: 'grace2@example.com', name: 'Grace 2' },
			]);

			const result = await searchUsers('token', {
				search: 'grace',
				limit: 1,
			});

			expect(result.users).toHaveLength(1);
		});

		it('returns an empty list without matches', async () => {
			wireDirectory([{ id: ME, email: 'ada@example.com', name: 'Ada' }]);

			await expect(
				searchUsers('token', { search: 'nadie', limit: 20 }),
			).resolves.toEqual({ users: [] });
		});

		it('matches accounts without email or metadata', async () => {
			getUser.mockResolvedValue({
				data: { user: { ...supabaseUserFixture, id: ME } },
				error: null,
			});
			const partialList = jest.fn().mockResolvedValue({
				data: {
					users: [
						{
							...supabaseUserFixture,
							id: THEM,
							email: null,
							user_metadata: { name: 'Grace' },
						},
						{
							...supabaseUserFixture,
							id: OTHER,
							email: 'alan@example.com',
							user_metadata: null,
						},
					],
				},
				error: null,
			});
			jest.mocked(getSupabaseClient).mockReturnValue({
				auth: { getUser },
			} as never);
			jest.mocked(getSupabaseAdminClient).mockReturnValue({
				auth: { admin: { listUsers: partialList } },
			} as never);

			const byName = await searchUsers('token', { search: 'grace', limit: 20 });
			expect(byName.users).toHaveLength(1);
			expect(byName.users[0]).toMatchObject({ email: '', name: 'Grace' });

			const byEmail = await searchUsers('token', {
				search: 'alan@exam',
				limit: 20,
			});
			expect(byEmail.users).toHaveLength(1);
			expect(byEmail.users[0]).toMatchObject({
				email: 'alan@example.com',
				name: null,
			});
		});

		it('treats a missing users array as empty', async () => {
			getUser.mockResolvedValue({
				data: { user: { ...supabaseUserFixture, id: ME } },
				error: null,
			});
			const emptyList = jest.fn().mockResolvedValue({
				data: {},
				error: null,
			});
			jest.mocked(getSupabaseClient).mockReturnValue({
				auth: { getUser },
			} as never);
			jest.mocked(getSupabaseAdminClient).mockReturnValue({
				auth: { admin: { listUsers: emptyList } },
			} as never);

			await expect(
				searchUsers('token', { search: 'grace', limit: 20 }),
			).resolves.toEqual({ users: [] });
		});

		it('attaches stored settings to each match', async () => {
			wireDirectory([{ id: THEM, email: 'grace@example.com', name: 'Grace' }]);

			const result = await searchUsers('token', { search: 'grace', limit: 20 });

			expect(result.users[0]).toMatchObject({
				email: 'grace@example.com',
				name: 'Grace',
				theme: null,
				avatar: null,
			});
		});

		it('throws 503 when the provider listing fails', async () => {
			getUser.mockResolvedValue({
				data: { user: { ...supabaseUserFixture, id: ME } },
				error: null,
			});
			const failingList = jest.fn().mockResolvedValue({
				data: { users: [] },
				error: { message: 'down' },
			});
			jest.mocked(getSupabaseClient).mockReturnValue({
				auth: { getUser },
			} as never);
			jest.mocked(getSupabaseAdminClient).mockReturnValue({
				auth: { admin: { listUsers: failingList } },
			} as never);

			await expect(
				searchUsers('token', { search: 'grace', limit: 20 }),
			).rejects.toMatchObject({ status: 503 });
		});
	});
});
