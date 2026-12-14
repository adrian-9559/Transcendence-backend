import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import { supabaseUserFixture } from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';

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

const getUser = jest.fn();
const listUsers = jest.fn();
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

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

const getUserById = jest.fn();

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
		auth: { admin: { listUsers, getUserById } },
	} as never);
}

/**
 * Base de datos de test: **PGlite** (Postgres de verdad, con la RLS
 * de producción). El proveedor Auth es lo único que va doble.
 */
let testDb: TestDatabase;

beforeAll(async () => {
	testDb = await createTestDatabase();
	await createAuthUser(testDb.sql, ME);
	await createAuthUser(testDb.sql, THEM);
	useTestDatabase(testDb);
});

afterAll(async () => {
	await closeTestDatabase();
	await testDb.close();
});

describe('GET /api/users/:id', () => {
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from profiles`;
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { getUser },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { getUserById } },
		} as never);
	});

	/**
	 * EN: Wires mocked auth and single-user fetch for a pilot.
	 * ES: Conecta los dobles de auth y lectura de un piloto.
	 * @param id EN: Target pilot id. / ES: Id del piloto objetivo.
	 * @param email EN: Pilot email. / ES: Correo del piloto.
	 * @param name EN: Pilot display name. / ES: Nombre visible del piloto.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function wirePilot(id: string, email: string, name: string | null) {
		const named = { ...supabaseUserFixture, user_metadata: { name } };
		getUser.mockResolvedValue({
			data: { user: { ...named, id: ME } },
			error: null,
		});
		getUserById.mockResolvedValue({
			data: {
				user: { ...named, id, email },
			},
			error: null,
		});
	}

	it('401 sin cabecera Authorization', async () => {
		const res = await client.get(`/api/users/${THEM}`);

		expect(res.status).toBe(401);
		expect(getUserById).not.toHaveBeenCalled();
	});

	it('400 con un UUID inválido', async () => {
		wirePilot(THEM, 'grace@example.com', 'Grace');

		const res = await client.get('/api/users/no-uuid').set(AUTH);

		expect(res.status).toBe(400);
		expect(getUserById).not.toHaveBeenCalled();
	});

	it('404 si el piloto no existe', async () => {
		getUser.mockResolvedValue({
			data: { user: { ...supabaseUserFixture, id: ME } },
			error: null,
		});
		getUserById.mockResolvedValue({
			data: { user: null },
			error: { message: 'not found' },
		});

		const res = await client.get(`/api/users/${THEM}`).set(AUTH);

		expect(res.status).toBe(404);
		expect(apiError(res).code).toBe('NOT_FOUND');
	});

	it('200 con el perfil público completo', async () => {
		wirePilot(THEM, 'grace@example.com', null);
		await testDb.sql`insert into profiles
			(user_id, name, theme, avatar_shape, avatar_eyes, avatar_color, avatar_url, level)
			values (${THEM}, 'Grace', 'violet', 'Hex flat', 'Stars', 'magenta', ${THEM.concat('/foto.png')}, 3)`;

		const res = await client.get(`/api/users/${THEM}`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			id: THEM,
			name: 'Grace',
			theme: 'violet',
			avatar: { shape: 'Hex flat', eyes: 'Stars', color: 'magenta' },
			level: 3,
			avatarUrl: expect.stringContaining(`/avatars/${THEM}/foto.png`),
			createdAt: '2024-01-01T00:00:00.000Z',
		});
	});

	it('200 con valores por defecto si no hay fila y sin datos privados', async () => {
		wirePilot(THEM, 'grace@example.com', 'Grace Hopper');

		const res = await client.get(`/api/users/${THEM}`).set(AUTH);

		expect(res.status).toBe(200);
		const body = data(res);
		expect(body).toEqual({
			id: THEM,
			name: 'Grace Hopper',
			theme: null,
			avatar: null,
			level: 1,
			avatarUrl: null,
			createdAt: '2024-01-01T00:00:00.000Z',
		});
		expect(body).not.toHaveProperty('email');
		expect(body).not.toHaveProperty('lastSignInAt');
	});

	it('el perfil propio coincide con /me sin el correo', async () => {
		wirePilot(ME, 'ada@example.com', 'Ada');
		await testDb.sql`insert into profiles
			(user_id, theme, avatar_shape, avatar_eyes, avatar_color, level)
			values (${ME}, 'lime', 'Star', 'Rings', 'cyan', 2)`;

		const mine = await client.get('/api/auth/me').set(AUTH);
		const pub = await client.get(`/api/users/${ME}`).set(AUTH);

		expect(mine.status).toBe(200);
		expect(pub.status).toBe(200);
		expect(data(mine)).toMatchObject({ email: 'ada@example.com' });
		expect(data(pub)).toEqual({
			id: ME,
			name: 'Ada',
			theme: 'lime',
			avatar: { shape: 'Star', eyes: 'Rings', color: 'cyan' },
			level: 2,
			avatarUrl: null,
			createdAt: '2024-01-01T00:00:00.000Z',
		});
	});
});

describe('GET /api/users', () => {
	beforeEach(async () => {
		getUser.mockReset();
		listUsers.mockReset();
		await testDb.sql`delete from profiles`;
	});

	it('401 sin cabecera Authorization', async () => {
		const res = await client.get('/api/users?search=grace');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
	});

	it('400 con búsqueda de menos de 2 caracteres', async () => {
		wireDirectory([]);

		const res = await client.get('/api/users?search=g').set(AUTH);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
	});

	it('200 con los usuarios que coinciden por nombre o email', async () => {
		wireDirectory([
			{ id: ME, email: 'ada@example.com', name: 'Ada' },
			{ id: THEM, email: 'grace@example.com', name: 'Grace Hopper' },
			{
				id: '33333333-3333-4333-8333-333333333333',
				email: 'alan@example.com',
				name: 'Alan',
			},
		]);

		const res = await client.get('/api/users?search=++grace++').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			users: [expect.objectContaining({ email: 'grace@example.com' })],
		});
	});

	it('200 con lista vacía sin resultados, nunca 404', async () => {
		wireDirectory([
			{ id: ME, email: 'ada@example.com', name: 'Ada' },
			{ id: THEM, email: 'grace@example.com', name: 'Grace' },
		]);

		const res = await client.get('/api/users?search=nadie-aqui').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ users: [] });
	});

	it('excluye siempre al propio usuario', async () => {
		wireDirectory([{ id: ME, email: 'ada@example.com', name: 'Ada' }]);

		const res = await client.get('/api/users?search=ada').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ users: [] });
	});

	it('503 si el proveedor falla al listar', async () => {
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

		const res = await client.get('/api/users?search=grace').set(AUTH);

		expect(res.status).toBe(503);
	});
});
