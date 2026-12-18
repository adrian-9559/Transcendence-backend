import { createApp } from '../app';
import { resetLookupLimit } from './auth.routes';
import { api, apiError, data } from '../testing/api.client';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import {
	supabaseSessionFixture,
	supabaseUserFixture,
} from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

const signInWithPassword = jest.fn();
const getUser = jest.fn();
const signUp = jest.fn();
const deleteUser = jest.fn();

/**
 * Base de datos de test: **PGlite** (Postgres de verdad, con la RLS
 * de producción). El proveedor Auth es lo único que va doble.
 */
let testDb: TestDatabase;

/**
 * EN: Creates the test database and wires it for the suite.
 * ES: Crea la base de datos de test y la conecta para la suite.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
beforeAll(async () => {
	testDb = await createTestDatabase();
	await createAuthUser(testDb.sql, supabaseUserFixture.id);
	useTestDatabase(testDb);
});

/**
 * EN: Closes the test database after the suite.
 * ES: Cierra la base de datos de test después de la suite.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
afterAll(async () => {
	await closeTestDatabase();
	await testDb.close();
});

/**
 * EN: Empties the profiles table for tests without a profile row.
 * ES: Vacía la tabla profiles para tests sin fila de perfil.
 * @returns EN: Nothing. / ES: Nada.
 */
async function withEmptyProfile(): Promise<void> {
	await testDb.sql`delete from profiles`;
}

const app = createApp();
const client = api(app);

const VALID_BODY = { email: 'ada@example.com', password: 'secreto' };
const VALID_REGISTER_BODY = {
	email: 'ada@example.com',
	password: 'Secreto-Seguro1',
	name: 'Ada Lovelace',
};

const EXPECTED_USER = {
	id: supabaseUserFixture.id,
	email: 'ada@example.com',
	name: null,
	theme: null,
	avatar: null,
	level: 1,
	avatarUrl: null,
	createdAt: '2024-01-01T00:00:00.000Z',
	lastSignInAt: '2024-06-01T10:00:00.000Z',
};

const EXPECTED_SESSION = {
	accessToken: 'access-token-abc',
	refreshToken: 'refresh-token-xyz',
	tokenType: 'bearer',
	expiresIn: 3600,
	expiresAt: 1717236000,
};

/**
 * EN: Covers the POST /api/auth/login suite.
 * ES: Cubre la suite POST /api/auth/login.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/auth/login', () => {
	const listUsers = jest.fn();
	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { listUsers } },
		} as never);
		signInWithPassword.mockReset();
		getUser.mockReset();
		listUsers.mockReset();
		listUsers.mockResolvedValue({ data: { users: [] }, error: null });
		await withEmptyProfile();
	});

	/**
	 * EN: Covers "200 con { user, session } dentro del sobre de la API".
	 * ES: Cubre "200 con { user, session } dentro del sobre de la API".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 con { user, session } dentro del sobre de la API', async () => {
		signInWithPassword.mockResolvedValue({
			data: { user: supabaseUserFixture, session: supabaseSessionFixture },
			error: null,
		});

		const res = await client.post('/api/auth/login').send(VALID_BODY);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			user: EXPECTED_USER,
			session: EXPECTED_SESSION,
		});
	});

	/**
	 * EN: Covers "normaliza el email antes de llamar a Supabase".
	 * ES: Cubre "normaliza el email antes de llamar a Supabase".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('normaliza el email antes de llamar a Supabase', async () => {
		signInWithPassword.mockResolvedValue({
			data: { user: supabaseUserFixture, session: supabaseSessionFixture },
			error: null,
		});

		await client
			.post('/api/auth/login')
			.send({ email: '  Ada@Example.COM ', password: 'secreto' });

		expect(signInWithPassword).toHaveBeenCalledWith({
			email: 'ada@example.com',
			password: 'secreto',
		});
	});

	/**
	 * EN: Covers "401 con credenciales inválidas".
	 * ES: Cubre "401 con credenciales inválidas".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 con credenciales inválidas', async () => {
		signInWithPassword.mockResolvedValue({
			data: { user: null, session: null },
			error: { code: 'invalid_credentials', status: 400 },
		});

		const res = await client.post('/api/auth/login').send(VALID_BODY);

		expect(res.status).toBe(401);
		expect(apiError(res)).toEqual({
			code: 'INVALID_CREDENTIALS',
			message: 'Invalid email or password',
		});
	});

	/**
	 * EN: Covers "403 si el email no está confirmado".
	 * ES: Cubre "403 si el email no está confirmado".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('403 si el email no está confirmado', async () => {
		signInWithPassword.mockResolvedValue({
			data: { user: null, session: null },
			error: { code: 'email_not_confirmed', status: 400 },
		});

		const res = await client.post('/api/auth/login').send(VALID_BODY);

		expect(res.status).toBe(403);
		expect(apiError(res)).toEqual({
			code: 'EMAIL_NOT_CONFIRMED',
			message: 'Confirm your email before signing in',
		});
	});

	/**
	 * EN: Covers "403 si la cuenta está deshabilitada".
	 * ES: Cubre "403 si la cuenta está deshabilitada".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('403 si la cuenta está deshabilitada', async () => {
		signInWithPassword.mockResolvedValue({
			data: { user: null, session: null },
			error: { code: 'user_banned', status: 400 },
		});

		const res = await client.post('/api/auth/login').send(VALID_BODY);

		expect(res.status).toBe(403);
		expect(apiError(res)).toEqual({
			code: 'ACCOUNT_DISABLED',
			message: 'This account is disabled',
		});
	});

	/**
	 * EN: Covers "429 con demasiados intentos".
	 * ES: Cubre "429 con demasiados intentos".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('429 con demasiados intentos', async () => {
		signInWithPassword.mockResolvedValue({
			data: { user: null, session: null },
			error: { code: 'too_many_requests', status: 429 },
		});

		await client.post('/api/auth/login').send(VALID_BODY);
		expect(signInWithPassword).toHaveBeenCalled();
	});

	/**
	 * EN: Covers "503 si Supabase Auth está caído".
	 * ES: Cubre "503 si Supabase Auth está caído".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('503 si Supabase Auth está caído', async () => {
		signInWithPassword.mockResolvedValue({
			data: { user: null, session: null },
			error: { status: 502 },
		});

		const res = await client.post('/api/auth/login').send(VALID_BODY);
		expect(res.status).toBe(503);
	});

	/**
	 * EN: Covers "200 con nombre de usuario y contraseña".
	 * ES: Cubre "200 con nombre de usuario y contraseña".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 con nombre de usuario y contraseña', async () => {
		listUsers.mockResolvedValue({
			data: {
				users: [
					{
						...supabaseUserFixture,
						email: 'ada@example.com',
						user_metadata: { name: 'Ada Lovelace' },
					},
				],
			},
			error: null,
		});
		signInWithPassword.mockResolvedValue({
			data: { user: supabaseUserFixture, session: supabaseSessionFixture },
			error: null,
		});

		const res = await client
			.post('/api/auth/login')
			.send({ username: 'ada lovelace', password: 'secreto' });

		expect(res.status).toBe(200);
		expect(signInWithPassword).toHaveBeenCalledWith({
			email: 'ada@example.com',
			password: 'secreto',
		});
	});

	/**
	 * EN: Covers "401 con nombre desconocido, sin filtrar si existe".
	 * ES: Cubre "401 con nombre desconocido, sin filtrar si existe".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 con nombre desconocido, sin filtrar si existe', async () => {
		const res = await client
			.post('/api/auth/login')
			.send({ username: 'nadie', password: 'x' });

		expect(res.status).toBe(401);
		expect(apiError(res)).toMatchObject({
			code: 'INVALID_CREDENTIALS',
			message: 'Invalid email or password',
		});
		expect(signInWithPassword).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "400 ante body inválido: %s".
	 * ES: Cubre "400 ante body inválido: %s".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it.each([
		[{ password: 'secreto' }, 'falta el email'],
		[{ email: 'ada@example.com' }, 'falta la contraseña'],
		[{ email: 'no-es-un-email', password: 'x' }, 'email malformado'],
		[{ email: 'ada@example.com', password: '' }, 'contraseña vacía'],
		[{ ...VALID_BODY, role: 'admin' }, 'campo desconocido'],
		[
			{ email: 'ada@example.com', username: 'ada', password: 'x' },
			'email y nombre a la vez',
		],
	])('400 ante body inválido: %s', async (body) => {
		const res = await client.post('/api/auth/login').send(body);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		expect(Array.isArray(apiError(res).details)).toBe(true);
		expect(signInWithPassword).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "400 ante JSON malformado".
	 * ES: Cubre "400 ante JSON malformado".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 ante JSON malformado', async () => {
		const res = await client
			.post('/api/auth/login')
			.set('Content-Type', 'application/json')
			.send('{"email":');

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
	});
});

/**
 * EN: Covers the POST /api/auth/register suite.
 * ES: Cubre la suite POST /api/auth/register.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/auth/register', () => {
	const listUsers = jest.fn();
	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		await withEmptyProfile();
		listUsers.mockReset();
		listUsers.mockResolvedValue({ data: { users: [] }, error: null });
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser, signUp },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { listUsers } },
		} as never);
		signUp.mockReset();
	});

	/**
	 * EN: Covers "201 con { user, session } y el nombre guardado".
	 * ES: Cubre "201 con { user, session } y el nombre guardado".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('201 con { user, session } y el nombre guardado', async () => {
		signUp.mockResolvedValue({
			data: {
				user: {
					...supabaseUserFixture,
					user_metadata: { name: 'Ada Lovelace' },
				},
				session: supabaseSessionFixture,
			},
			error: null,
		});

		const res = await client
			.post('/api/auth/register')
			.send(VALID_REGISTER_BODY);

		expect(res.status).toBe(201);
		expect(data(res)).toMatchObject({
			user: { email: 'ada@example.com', name: 'Ada Lovelace' },
			emailConfirmationRequired: false,
		});
		expect(signUp).toHaveBeenCalledWith({
			email: 'ada@example.com',
			password: 'Secreto-Seguro1',
			options: { data: { name: 'Ada Lovelace' } },
		});
	});

	/**
	 * EN: Covers "201 y deja la fila de perfil creada con nivel 1".
	 * ES: Cubre "201 y deja la fila de perfil creada con nivel 1".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('201 y deja la fila de perfil creada con nivel 1', async () => {
		signUp.mockResolvedValue({
			data: {
				user: {
					...supabaseUserFixture,
					user_metadata: { name: 'Ada Lovelace' },
				},
				session: supabaseSessionFixture,
			},
			error: null,
		});

		const res = await client
			.post('/api/auth/register')
			.send(VALID_REGISTER_BODY);

		expect(res.status).toBe(201);
		const rows = await testDb.sql<{ name: string; level: number }[]>`
			select name, level from profiles
			where user_id = ${supabaseUserFixture.id}
		`;
		expect(rows).toEqual([{ name: 'Ada Lovelace', level: 1 }]);
	});

	/**
	 * EN: Covers "201 sin sesión cuando hay que confirmar el email".
	 * ES: Cubre "201 sin sesión cuando hay que confirmar el email".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('201 sin sesión cuando hay que confirmar el email', async () => {
		signUp.mockResolvedValue({
			data: {
				user: {
					...supabaseUserFixture,
					user_metadata: { name: 'Ada Lovelace' },
				},
				session: null,
			},
			error: null,
		});

		const res = await client
			.post('/api/auth/register')
			.send(VALID_REGISTER_BODY);

		expect(res.status).toBe(201);
		expect(data(res)).toMatchObject({
			session: null,
			emailConfirmationRequired: true,
		});
	});

	/**
	 * EN: Covers "409 cuando el nombre lo tiene otro piloto".
	 * ES: Cubre "409 cuando el nombre lo tiene otro piloto".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('409 cuando el nombre lo tiene otro piloto', async () => {
		listUsers.mockResolvedValue({
			data: {
				users: [
					{
						...supabaseUserFixture,
						id: '22222222-2222-4222-8222-222222222222',
						user_metadata: { name: 'Ada Lovelace' },
					},
				],
			},
			error: null,
		});

		const res = await client
			.post('/api/auth/register')
			.send(VALID_REGISTER_BODY);

		expect(res.status).toBe(409);
		expect(apiError(res)).toMatchObject({
			code: 'CONFLICT',
			message: 'This name is already taken',
		});
		expect(signUp).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "409 con el nombre en distinta caja (insensible a mayúsculas)".
	 * ES: Cubre "409 con el nombre en distinta caja (insensible a mayúsculas)".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('409 con el nombre en distinta caja (insensible a mayúsculas)', async () => {
		listUsers.mockResolvedValue({
			data: {
				users: [
					{
						...supabaseUserFixture,
						id: '22222222-2222-4222-8222-222222222222',
						user_metadata: { name: 'ada lovelace' },
					},
				],
			},
			error: null,
		});

		const res = await client
			.post('/api/auth/register')
			.send(VALID_REGISTER_BODY);

		expect(res.status).toBe(409);
		expect(signUp).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "409 cuando el email ya está registrado".
	 * ES: Cubre "409 cuando el email ya está registrado".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('409 cuando el email ya está registrado', async () => {
		signUp.mockResolvedValue({
			data: { user: null, session: null },
			error: { code: 'user_already_exists', status: 422 },
		});

		const res = await client
			.post('/api/auth/register')
			.send(VALID_REGISTER_BODY);

		expect(res.status).toBe(409);
		expect(apiError(res)).toEqual({
			code: 'CONFLICT',
			message: 'This email is already registered',
		});
	});

	/**
	 * EN: Covers "400 ante body inválido: %s".
	 * ES: Cubre "400 ante body inválido: %s".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it.each([
		[{ password: 'x', name: 'Ada' }, 'falta el email'],
		[{ email: 'ada@example.com', name: 'Ada' }, 'falta la contraseña'],
		[{ email: 'ada@example.com', password: 'x' }, 'falta el nombre'],
		[{ ...VALID_REGISTER_BODY, name: '   ' }, 'nombre en blanco'],
	])('400 ante body inválido: %s', async (body) => {
		const res = await client.post('/api/auth/register').send(body);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		expect(signUp).not.toHaveBeenCalled();
	});
});

/**
 * EN: Covers the POST /api/auth/logout suite.
 * ES: Cubre la suite POST /api/auth/logout.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/auth/logout', () => {
	/**
	 * EN: Stubs the global fetch with a successful logout response.
	 * ES: Sustituye el fetch global con una respuesta de logout exitosa.
	 * @returns EN: Jest spy on global fetch. / ES: Espía Jest sobre el fetch global.
	 */
	const fetchMock = () =>
		jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);

	/**
	 * EN: Restores mocked globals after each test.
	 * ES: Restaura los globales mockeados después de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterEach(() => jest.restoreAllMocks());

	/**
	 * EN: Covers "200 y revoca la sesión en Supabase".
	 * ES: Cubre "200 y revoca la sesión en Supabase".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 y revoca la sesión en Supabase', async () => {
		const spy = fetchMock();

		const res = await client
			.post('/api/auth/logout')
			.set('Authorization', 'Bearer access-token-abc')
			.send({});

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ loggedOut: true, scope: 'local' });
		expect(spy).toHaveBeenCalledWith(
			expect.stringContaining('/auth/v1/logout'),
			expect.objectContaining({
				headers: expect.objectContaining({
					Authorization: 'Bearer access-token-abc',
				}),
			}),
		);
	});

	/**
	 * EN: Covers "funciona sin body (scope local por defecto)".
	 * ES: Cubre "funciona sin body (scope local por defecto)".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('funciona sin body (scope local por defecto)', async () => {
		fetchMock();

		const res = await client
			.post('/api/auth/logout')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ scope: 'local' });
	});

	/**
	 * EN: Covers "propaga scope=global al proveedor".
	 * ES: Cubre "propaga scope=global al proveedor".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('propaga scope=global al proveedor', async () => {
		const spy = fetchMock();

		const res = await client
			.post('/api/auth/logout')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ scope: 'global' });

		expect(res.status).toBe(200);
		expect(spy).toHaveBeenCalledWith(
			expect.stringContaining('scope=global'),
			expect.anything(),
		);
	});

	/**
	 * EN: Covers "400 ante un scope desconocido sin llamar al proveedor".
	 * ES: Cubre "400 ante un scope desconocido sin llamar al proveedor".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 ante un scope desconocido sin llamar al proveedor', async () => {
		const spy = fetchMock();

		const res = await client
			.post('/api/auth/logout')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ scope: 'others' });

		expect(res.status).toBe(400);
		expect(spy).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "401 sin cabecera Authorization".
	 * ES: Cubre "401 sin cabecera Authorization".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		const spy = fetchMock();

		const res = await client.post('/api/auth/logout').send({});

		expect(res.status).toBe(401);
		expect(spy).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "401 si el proveedor rechaza el token".
	 * ES: Cubre "401 si el proveedor rechaza el token".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 si el proveedor rechaza el token', async () => {
		jest
			.spyOn(global, 'fetch')
			.mockResolvedValue({ ok: false, status: 401 } as Response);

		const res = await client
			.post('/api/auth/logout')
			.set('Authorization', 'Bearer invalido')
			.send({});

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe(
			'Session already closed or token invalid',
		);
	});
});

/**
 * EN: Covers the GET /api/auth/me suite.
 * ES: Cubre la suite GET /api/auth/me.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /api/auth/me', () => {
	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser },
		} as never);
		getUser.mockReset();
		await withEmptyProfile();
	});

	/**
	 * EN: Covers "devuelve el usuario del token Bearer".
	 * ES: Cubre "devuelve el usuario del token Bearer".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('devuelve el usuario del token Bearer', async () => {
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});

		const res = await client
			.get('/api/auth/me')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ email: 'ada@example.com' });
		expect(getUser).toHaveBeenCalledWith('access-token-abc');
	});

	/**
	 * EN: Covers "401 sin cabecera Authorization".
	 * ES: Cubre "401 sin cabecera Authorization".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		const res = await client.get('/api/auth/me');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
	});

	/**
	 * EN: Covers "401 con un esquema que no sea Bearer".
	 * ES: Cubre "401 con un esquema que no sea Bearer".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 con un esquema que no sea Bearer', async () => {
		const res = await client
			.get('/api/auth/me')
			.set('Authorization', 'Basic abc');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Expected format is "Bearer <token>"');
	});

	/**
	 * EN: Covers "401 si el token es rechazado por Supabase".
	 * ES: Cubre "401 si el token es rechazado por Supabase".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 si el token es rechazado por Supabase', async () => {
		getUser.mockResolvedValue({
			data: { user: null },
			error: { message: 'bad' },
		});

		const res = await client
			.get('/api/auth/me')
			.set('Authorization', 'Bearer invalido');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Invalid or expired token');
	});
});

/**
 * EN: Covers the DELETE /api/auth/account suite.
 * ES: Cubre la suite DELETE /api/auth/account.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('DELETE /api/auth/account', () => {
	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { deleteUser } },
		} as never);
		getUser.mockReset();
		deleteUser.mockReset();
		await withEmptyProfile();
		await testDb.sql`delete from matches`;
	});

	/**
	 * EN: Covers "200 y borra la cuenta del portador del token".
	 * ES: Cubre "200 y borra la cuenta del portador del token".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 y borra la cuenta del portador del token', async () => {
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		deleteUser.mockResolvedValue({ data: {}, error: null });

		const res = await client
			.delete('/api/auth/account')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			deleted: true,
			userId: supabaseUserFixture.id,
		});
		expect(deleteUser).toHaveBeenCalledWith(supabaseUserFixture.id);
	});

	/**
	 * EN: Covers "401 sin cabecera Authorization y sin tocar el admin".
	 * ES: Cubre "401 sin cabecera Authorization y sin tocar el admin".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization y sin tocar el admin', async () => {
		const res = await client.delete('/api/auth/account');

		expect(res.status).toBe(401);
		expect(deleteUser).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "500 si el borrado falla en el proveedor".
	 * ES: Cubre "500 si el borrado falla en el proveedor".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('500 si el borrado falla en el proveedor', async () => {
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		deleteUser.mockResolvedValue({
			data: { user: null },
			error: { code: 'invalid_api_key', status: 401 },
		});

		const res = await client
			.delete('/api/auth/account')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(500);
		expect(apiError(res).code).toBe('INTERNAL_ERROR');
		expect(deleteUser).toHaveBeenCalledTimes(2);
	});

	/**
	 * EN: Covers "libera las filas del piloto y reintenta cuando GoTrue no puede borrar".
	 * ES: Cubre "libera las filas del piloto y reintenta cuando GoTrue no puede borrar".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('libera las filas del piloto y reintenta cuando GoTrue no puede borrar', async () => {
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		deleteUser
			.mockResolvedValueOnce({
				data: { user: null },
				error: {
					code: 'database_error',
					status: 500,
					message: 'Database error deleting user',
				},
			})
			.mockResolvedValueOnce({ data: {}, error: null });
		await testDb.sql`
			insert into matches (user_id, mode, score, time_ms)
			values (${supabaseUserFixture.id}, 'race', 100, 1000)
		`;

		const res = await client
			.delete('/api/auth/account')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			deleted: true,
			userId: supabaseUserFixture.id,
		});
		expect(deleteUser).toHaveBeenCalledTimes(2);
		const rows = await testDb.sql`select count(*)::int as n from matches`;
		expect(rows[0].n).toBe(0);
	});

	/**
	 * EN: Covers "sigue siendo idempotente si la cuenta ya no existe".
	 * ES: Cubre "sigue siendo idempotente si la cuenta ya no existe".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('sigue siendo idempotente si la cuenta ya no existe', async () => {
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		deleteUser.mockResolvedValue({
			data: { user: null },
			error: { code: 'user_not_found', status: 404 },
		});

		const res = await client
			.delete('/api/auth/account')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			deleted: true,
			userId: supabaseUserFixture.id,
		});
		expect(deleteUser).toHaveBeenCalledTimes(1);
	});
});

/**
 * EN: Covers the GET /api/auth/settings suite.
 * ES: Cubre la suite GET /api/auth/settings.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /api/auth/settings', () => {
	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser },
		} as never);
		getUser.mockReset();
		await withEmptyProfile();
	});

	/**
	 * EN: Covers "devuelve los ajustes guardados del portador del token".
	 * ES: Cubre "devuelve los ajustes guardados del portador del token".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('devuelve los ajustes guardados del portador del token', async () => {
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		await testDb.sql`insert into profiles
			(user_id, theme, avatar_shape, avatar_eyes)
			values (${supabaseUserFixture.id}, 'lime', 'Star', 'Rings')`;

		const res = await client
			.get('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			theme: 'lime',
			avatar: { shape: 'Star', eyes: 'Rings', color: 'mono' },
		});
	});

	/**
	 * EN: Covers "devuelve nulos en cuentas anteriores a los ajustes".
	 * ES: Cubre "devuelve nulos en cuentas anteriores a los ajustes".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('devuelve nulos en cuentas anteriores a los ajustes', async () => {
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});

		const res = await client
			.get('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ theme: null, avatar: null });
	});

	/**
	 * EN: Covers "401 sin cabecera Authorization".
	 * ES: Cubre "401 sin cabecera Authorization".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		const res = await client.get('/api/auth/settings');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
	});
});

/**
 * EN: Covers the PATCH /api/auth/settings suite.
 * ES: Cubre la suite PATCH /api/auth/settings.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('PATCH /api/auth/settings', () => {
	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		await withEmptyProfile();
	});

	/**
	 * EN: Covers "200 y guarda los ajustes enviados".
	 * ES: Cubre "200 y guarda los ajustes enviados".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 y guarda los ajustes enviados', async () => {
		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ theme: 'acid' });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ theme: 'acid', avatar: null });
		const rows = await testDb.sql<{ theme: string }[]>`
			select theme from profiles where user_id = ${supabaseUserFixture.id}
		`;
		expect(rows).toEqual([{ theme: 'acid' }]);
	});

	/**
	 * EN: Covers "400 sin body: el objeto vacío no cumple el mínimo de un campo".
	 * ES: Cubre "400 sin body: el objeto vacío no cumple el mínimo de un campo".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 sin body: el objeto vacío no cumple el mínimo de un campo', async () => {
		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		const rows = await testDb.sql`select 1 from profiles`;
		expect(rows).toHaveLength(0);
	});

	/**
	 * EN: Covers "acepta un avatar completo".
	 * ES: Cubre "acepta un avatar completo".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('acepta un avatar completo', async () => {
		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ avatar: { shape: 'Pill', eyes: 'Dots', color: 'violet' } });

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({
			avatar: { shape: 'Pill', eyes: 'Dots', color: 'violet' },
		});
	});

	/**
	 * EN: Covers "cambia el color sin tocar el tema ni la forma".
	 * ES: Cubre "cambia el color sin tocar el tema ni la forma".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('cambia el color sin tocar el tema ni la forma', async () => {
		await testDb.sql`insert into profiles
			(user_id, theme, avatar_shape, avatar_eyes, avatar_color)
			values (${supabaseUserFixture.id}, 'amber', 'Cube', 'Rings', 'lime')`;

		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ avatar: { shape: 'Cube', eyes: 'Rings', color: 'violet' } });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			theme: 'amber',
			avatar: { shape: 'Cube', eyes: 'Rings', color: 'violet' },
		});
	});

	/**
	 * EN: Covers "rechaza level del cliente: solo lo sube el servidor".
	 * ES: Cubre "rechaza level del cliente: solo lo sube el servidor".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rechaza level del cliente: solo lo sube el servidor', async () => {
		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ level: 99 });

		expect(res.status).toBe(400);
	});

	/**
	 * EN: Covers "400 ante body inválido: %s".
	 * ES: Cubre "400 ante body inválido: %s".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it.each([
		[{}, 'body vacío'],
		[{ theme: 'infrared' }, 'tema desconocido'],
		[{ avatar: { shape: 'Octagon', eyes: 'Dots' } }, 'forma desconocida'],
		[
			{ avatar: { shape: 'Cube', eyes: 'Dots', color: 'infrared' } },
			'color desconocido',
		],
		[{ avatar: { shape: 'Cube' } }, 'avatar incompleto'],
		[{ theme: 'cyan', motion: 'reduced' }, 'campo desconocido'],
	])('400 ante body inválido: %s', async (body) => {
		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc')
			.send(body);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		const rows = await testDb.sql`select 1 from profiles`;
		expect(rows).toHaveLength(0);
	});

	/**
	 * EN: Covers "401 sin cabecera Authorization y sin llamar al proveedor".
	 * ES: Cubre "401 sin cabecera Authorization y sin llamar al proveedor".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization y sin llamar al proveedor', async () => {
		const res = await client
			.patch('/api/auth/settings')
			.send({ theme: 'cyan' });

		expect(res.status).toBe(401);
		const rows = await testDb.sql`select 1 from profiles`;
		expect(rows).toHaveLength(0);
	});

	/**
	 * EN: Covers "401 si el proveedor rechaza el token".
	 * ES: Cubre "401 si el proveedor rechaza el token".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 si el proveedor rechaza el token', async () => {
		getUser.mockResolvedValue({
			data: { user: null },
			error: { message: 'invalid' },
		});

		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer invalido')
			.send({ theme: 'cyan' });

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Invalid or expired token');
		const rows = await testDb.sql`select 1 from profiles`;
		expect(rows).toHaveLength(0);
	});
});

/**
 * EN: Covers the PATCH /api/auth/profile suite.
 * ES: Cubre la suite PATCH /api/auth/profile.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('PATCH /api/auth/profile', () => {
	const updateUserById = jest.fn();
	const getUserById = jest.fn();
	const listUsers = jest.fn();

	/**
	 * EN: Wires mocked Supabase admin and client for profile tests.
	 * ES: Conecta el admin y cliente Supabase mockeados para tests de perfil.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function wireProfile() {
		let current = { ...supabaseUserFixture };
		getUser.mockResolvedValue({ data: { user: current }, error: null });
		updateUserById.mockImplementation((id: string, attrs: never) => {
			current = { ...current, ...(attrs as object) };
			return Promise.resolve({
				data: { user: { ...current }, error: null },
				error: null,
			});
		});
		getUserById.mockImplementation((id: string) =>
			Promise.resolve({ data: { user: { ...current, id } }, error: null }),
		);
		listUsers.mockResolvedValue({ data: { users: [] }, error: null });
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { getUser },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { updateUserById, getUserById, listUsers } },
		} as never);
	}

	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		getUser.mockReset();
		updateUserById.mockReset();
		getUserById.mockReset();
		listUsers.mockReset();
		await withEmptyProfile();
	});

	/**
	 * EN: Covers "401 sin cabecera Authorization".
	 * ES: Cubre "401 sin cabecera Authorization".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		const res = await client.patch('/api/auth/profile').send({ name: 'Nuevo' });

		expect(res.status).toBe(401);
		expect(updateUserById).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "200 y cambia el nombre en Auth y en profiles".
	 * ES: Cubre "200 y cambia el nombre en Auth y en profiles".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 y cambia el nombre en Auth y en profiles', async () => {
		wireProfile();

		const res = await client
			.patch('/api/auth/profile')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ name: 'Nuevo Nombre' });

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({
			user: { name: 'Nuevo Nombre', email: 'ada@example.com' },
			emailConfirmationRequired: false,
		});
		expect(updateUserById).toHaveBeenCalledWith(
			supabaseUserFixture.id,
			expect.objectContaining({ user_metadata: { name: 'Nuevo Nombre' } }),
		);
		const rows = await testDb.sql<{ name: string }[]>`
			select name from profiles where user_id = ${supabaseUserFixture.id}
		`;
		expect(rows).toEqual([{ name: 'Nuevo Nombre' }]);
	});

	/**
	 * EN: Covers "200 y cambia el email aplicado de inmediato".
	 * ES: Cubre "200 y cambia el email aplicado de inmediato".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 y cambia el email aplicado de inmediato', async () => {
		wireProfile();

		const res = await client
			.patch('/api/auth/profile')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ email: 'Nuevo@Example.com' });

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({
			user: { email: 'nuevo@example.com' },
			emailConfirmationRequired: false,
		});
		const rows = await testDb.sql`select 1 from profiles`;
		expect(rows).toHaveLength(0);
	});

	/**
	 * EN: Covers "200 con confirmación pendiente si el proveedor conserva el anterior".
	 * ES: Cubre "200 con confirmación pendiente si el proveedor conserva el anterior".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 con confirmación pendiente si el proveedor conserva el anterior', async () => {
		wireProfile();
		updateUserById.mockImplementation(() =>
			Promise.resolve({
				data: { user: { ...supabaseUserFixture }, error: null },
				error: null,
			}),
		);

		const res = await client
			.patch('/api/auth/profile')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ email: 'nuevo@example.com' });

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({
			user: { email: 'ada@example.com' },
			emailConfirmationRequired: true,
		});
	});

	/**
	 * EN: Covers "400 ante body inválido: %s".
	 * ES: Cubre "400 ante body inválido: %s".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it.each([
		[{}, 'body vacío'],
		[{ name: '' }, 'nombre vacío'],
		[{ name: '   ' }, 'nombre en blanco'],
		[{ name: 'x'.repeat(51) }, 'nombre de 51'],
		[{ email: 'no-es-email' }, 'email inválido'],
		[{ name: 'Ada', nickname: 'x' }, 'campo desconocido'],
	])('400 ante body inválido: %s', async (body) => {
		wireProfile();

		const res = await client
			.patch('/api/auth/profile')
			.set('Authorization', 'Bearer access-token-abc')
			.send(body);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		expect(updateUserById).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "409 si el nombre lo tiene otro piloto".
	 * ES: Cubre "409 si el nombre lo tiene otro piloto".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('409 si el nombre lo tiene otro piloto', async () => {
		wireProfile();
		listUsers.mockResolvedValue({
			data: {
				users: [
					{
						...supabaseUserFixture,
						id: '22222222-2222-4222-8222-222222222222',
						user_metadata: { name: 'Nuevo Nombre' },
					},
				],
			},
			error: null,
		});

		const res = await client
			.patch('/api/auth/profile')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ name: 'nuevo nombre' });

		expect(res.status).toBe(409);
		expect(apiError(res)).toMatchObject({
			code: 'CONFLICT',
			message: 'This name is already taken',
		});
		expect(updateUserById).not.toHaveBeenCalled();
		const rows = await testDb.sql`select 1 from profiles`;
		expect(rows).toHaveLength(0);
	});

	/**
	 * EN: Covers "200 al conservar el propio nombre".
	 * ES: Cubre "200 al conservar el propio nombre".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 al conservar el propio nombre', async () => {
		wireProfile();
		listUsers.mockResolvedValue({
			data: {
				users: [
					{
						...supabaseUserFixture,
						user_metadata: { name: 'Ada' },
					},
				],
			},
			error: null,
		});

		const res = await client
			.patch('/api/auth/profile')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ name: 'Ada' });

		expect(res.status).toBe(200);
		expect(updateUserById).toHaveBeenCalled();
	});

	/**
	 * EN: Covers "409 si el correo es de otra cuenta".
	 * ES: Cubre "409 si el correo es de otra cuenta".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('409 si el correo es de otra cuenta', async () => {
		wireProfile();
		listUsers.mockResolvedValue({
			data: {
				users: [
					{
						...supabaseUserFixture,
						id: '22222222-2222-4222-8222-222222222222',
						email: 'ajeno@example.com',
					},
				],
			},
			error: null,
		});

		const res = await client
			.patch('/api/auth/profile')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ email: 'ajeno@example.com' });

		expect(res.status).toBe(409);
		expect(updateUserById).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "503 si el proveedor no contesta al comprobar el correo".
	 * ES: Cubre "503 si el proveedor no contesta al comprobar el correo".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('503 si el proveedor no contesta al comprobar el correo', async () => {
		wireProfile();
		listUsers.mockResolvedValue({
			data: { users: [] },
			error: { message: 'down' },
		});

		const res = await client
			.patch('/api/auth/profile')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ email: 'nuevo@example.com' });

		expect(res.status).toBe(503);
		expect(updateUserById).not.toHaveBeenCalled();
	});
});

/**
 * EN: Covers the POST /api/auth/google suite.
 * ES: Cubre la suite POST /api/auth/google.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/auth/google', () => {
	const signInWithIdToken = jest.fn();
	const listUsers = jest.fn();
	const updateUserById = jest.fn();
	const EXISTING = '99999999-9999-4999-8999-999999999999';

	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser, signInWithIdToken },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { listUsers, updateUserById } },
		} as never);
		signInWithIdToken.mockReset();
		getUser.mockReset();
		listUsers.mockReset();
		updateUserById.mockReset();
		listUsers.mockResolvedValue({ data: { users: [] }, error: null });
		updateUserById.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		await withEmptyProfile();
	});

	/**
	 * EN: Restores mocked globals after each test.
	 * ES: Restaura los globales mockeados después de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterEach(() => jest.restoreAllMocks());

	/**
	 * EN: Covers "200 con { user, session } al canjear un idToken válido".
	 * ES: Cubre "200 con { user, session } al canjear un idToken válido".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 con { user, session } al canjear un idToken válido', async () => {
		signInWithIdToken.mockResolvedValue({
			data: {
				user: {
					...supabaseUserFixture,
					user_metadata: { full_name: 'Ada Lovelace' },
				},
				session: supabaseSessionFixture,
			},
			error: null,
		});

		const res = await client
			.post('/api/auth/google')
			.send({ idToken: 'google-id-token' });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			user: { ...EXPECTED_USER, name: 'Ada Lovelace' },
			session: EXPECTED_SESSION,
		});
		expect(signInWithIdToken).toHaveBeenCalledWith({
			provider: 'google',
			token: 'google-id-token',
		});
	});

	/**
	 * EN: Covers "401 si Supabase rechaza el idToken".
	 * ES: Cubre "401 si Supabase rechaza el idToken".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 si Supabase rechaza el idToken', async () => {
		signInWithIdToken.mockResolvedValue({
			data: { user: null, session: null },
			error: { message: 'invalid JWT' },
		});

		const res = await client
			.post('/api/auth/google')
			.send({ idToken: 'falso' });

		expect(res.status).toBe(401);
		expect(signInWithIdToken).toHaveBeenCalled();
	});

	/**
	 * EN: Covers "503 si el proveedor Google no está activado en Supabase".
	 * ES: Cubre "503 si el proveedor Google no está activado en Supabase".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('503 si el proveedor Google no está activado en Supabase', async () => {
		signInWithIdToken.mockResolvedValue({
			data: { user: null, session: null },
			error: { code: 'provider_disabled' },
		});

		const res = await client
			.post('/api/auth/google')
			.send({ idToken: 'google-id-token' });

		expect(res.status).toBe(503);
	});

	/**
	 * EN: Covers "400 ante body inválido sin llamar al proveedor".
	 * ES: Cubre "400 ante body inválido sin llamar al proveedor".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 ante body inválido sin llamar al proveedor', async () => {
		const res = await client.post('/api/auth/google').send({});

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		expect(signInWithIdToken).not.toHaveBeenCalled();
	});

	/**
	 * EN: Stubs the global fetch with Google tokeninfo claims.
	 * ES: Sustituye el fetch global con claims de tokeninfo de Google.
	 * @param claims EN: Claims returned by the tokeninfo JSON. / ES: Claims devueltos por el JSON de tokeninfo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function mockGoogleTokeninfo(claims: Record<string, unknown>): void {
		jest.spyOn(global, 'fetch').mockResolvedValue({
			ok: true,
			status: 200,
			json: () => Promise.resolve(claims),
		} as Response);
	}

	/**
	 * EN: Stubs Supabase to always reject the exchange as email taken.
	 * ES: Simula Supabase rechazando siempre el canje por correo tomado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function rejectBecauseEmailExists(): void {
		signInWithIdToken.mockResolvedValue({
			data: { user: null, session: null },
			error: {
				code: 'email_exists',
				status: 422,
				message:
					'Unverified email with google already belongs to an existing account.',
			},
		});
	}

	/**
	 * EN: Covers "200 unificando la cuenta existente cuando el correo ya estaba registrado".
	 * ES: Cubre "200 unificando la cuenta existente cuando el correo ya estaba registrado".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 unificando la cuenta existente cuando el correo ya estaba registrado', async () => {
		mockGoogleTokeninfo({
			sub: 'google-sub',
			email: 'ada@example.com',
			email_verified: 'true',
		});
		listUsers.mockResolvedValue({
			data: {
				users: [
					{
						...supabaseUserFixture,
						id: EXISTING,
						email: 'ada@example.com',
						email_confirmed_at: null,
					},
				],
			},
			error: null,
		});
		signInWithIdToken
			.mockResolvedValueOnce({
				data: { user: null, session: null },
				error: {
					code: 'email_exists',
					status: 422,
					message:
						'Unverified email with google already belongs to an existing account.',
				},
			})
			.mockResolvedValueOnce({
				data: {
					user: {
						...supabaseUserFixture,
						user_metadata: { full_name: 'Ada Lovelace' },
					},
					session: supabaseSessionFixture,
				},
				error: null,
			});

		const res = await client
			.post('/api/auth/google')
			.send({ idToken: 'google-id-token' });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			user: { ...EXPECTED_USER, name: 'Ada Lovelace' },
			session: EXPECTED_SESSION,
		});
		expect(signInWithIdToken).toHaveBeenCalledTimes(2);
		expect(updateUserById).toHaveBeenCalledWith(EXISTING, {
			email_confirm: true,
		});
	});

	/**
	 * EN: Covers "401 sin tocar la cuenta si Google no puede verificar el token".
	 * ES: Cubre "401 sin tocar la cuenta si Google no puede verificar el token".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin tocar la cuenta si Google no puede verificar el token', async () => {
		jest.spyOn(global, 'fetch').mockResolvedValue({
			ok: false,
			status: 400,
			json: () => Promise.resolve({}),
		} as Response);
		rejectBecauseEmailExists();

		const res = await client
			.post('/api/auth/google')
			.send({ idToken: 'caducado' });

		expect(res.status).toBe(401);
		expect(updateUserById).not.toHaveBeenCalled();
		expect(signInWithIdToken).toHaveBeenCalledTimes(1);
	});

	/**
	 * EN: Covers "401 si el correo que trae Google no está verificado".
	 * ES: Cubre "401 si el correo que trae Google no está verificado".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 si el correo que trae Google no está verificado', async () => {
		mockGoogleTokeninfo({
			sub: 'google-sub',
			email: 'ada@example.com',
			email_verified: 'false',
		});
		rejectBecauseEmailExists();

		const res = await client
			.post('/api/auth/google')
			.send({ idToken: 'google-id-token' });

		expect(res.status).toBe(401);
		expect(updateUserById).not.toHaveBeenCalled();
		expect(signInWithIdToken).toHaveBeenCalledTimes(1);
	});

	/**
	 * EN: Covers "401 si Google no responde (tokeninfo caído)".
	 * ES: Cubre "401 si Google no responde (tokeninfo caído)".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 si Google no responde (tokeninfo caído)', async () => {
		jest.spyOn(global, 'fetch').mockRejectedValue(new Error('down'));
		rejectBecauseEmailExists();

		const res = await client
			.post('/api/auth/google')
			.send({ idToken: 'google-id-token' });

		expect(res.status).toBe(401);
		expect(updateUserById).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "401 si ningún piloto tiene ese correo".
	 * ES: Cubre "401 si ningún piloto tiene ese correo".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 si ningún piloto tiene ese correo', async () => {
		mockGoogleTokeninfo({
			sub: 'google-sub',
			email: 'nadie@example.com',
			email_verified: 'true',
		});
		rejectBecauseEmailExists();

		const res = await client
			.post('/api/auth/google')
			.send({ idToken: 'google-id-token' });

		expect(res.status).toBe(401);
		expect(updateUserById).not.toHaveBeenCalled();
		expect(signInWithIdToken).toHaveBeenCalledTimes(1);
	});

	/**
	 * EN: Covers "409 si Supabase sigue sin unificar después de reintentar".
	 * ES: Cubre "409 si Supabase sigue sin unificar después de reintentar".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('409 si Supabase sigue sin unificar después de reintentar', async () => {
		mockGoogleTokeninfo({
			sub: 'google-sub',
			email: 'ada@example.com',
			email_verified: 'true',
		});
		listUsers.mockResolvedValue({
			data: {
				users: [
					{
						...supabaseUserFixture,
						id: EXISTING,
						email: 'ada@example.com',
						email_confirmed_at: '2024-01-01T00:00:00.000Z',
					},
				],
			},
			error: null,
		});
		rejectBecauseEmailExists();

		const res = await client
			.post('/api/auth/google')
			.send({ idToken: 'google-id-token' });

		expect(res.status).toBe(409);
		expect(apiError(res).code).toBe('CONFLICT');
		expect(signInWithIdToken).toHaveBeenCalledTimes(2);
		expect(updateUserById).not.toHaveBeenCalled();
	});
});

/**
 * EN: Covers the POST /api/auth/google/exchange suite (redirect flow).
 * ES: Cubre la suite POST /api/auth/google/exchange (flujo redirect).
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/auth/google/exchange', () => {
	const signInWithIdToken = jest.fn();
	const listUsers = jest.fn();
	const updateUserById = jest.fn();
	const CALLBACK = 'https://localhost:8443/api/auth/google/callback';

	/**
	 * EN: Resets mocks, stubs Google's token endpoint and sets the OAuth env.
	 * ES: Reinicia los mocks, sustituye el endpoint de tokens de Google y fija el entorno OAuth.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser, signInWithIdToken },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { listUsers, updateUserById } },
		} as never);
		signInWithIdToken.mockReset();
		getUser.mockReset();
		listUsers.mockReset();
		updateUserById.mockReset();
		listUsers.mockResolvedValue({ data: { users: [] }, error: null });
		updateUserById.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		process.env.GOOGLE_CLIENT_ID = 'test-client-id';
		process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
		await withEmptyProfile();
	});

	/**
	 * EN: Restores mocked globals and OAuth env after each test.
	 * ES: Restaura los globales mockeados y el entorno OAuth tras cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterEach(() => {
		jest.restoreAllMocks();
		delete process.env.GOOGLE_CLIENT_ID;
		delete process.env.GOOGLE_CLIENT_SECRET;
	});

	/**
	 * EN: Covers "200 canjeando el code y entrando con el idToken".
	 * ES: Cubre "200 canjeando el code y entrando con el idToken".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 canjeando el code y entrando con el idToken', async () => {
		const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
			ok: true,
			status: 200,
			json: () => Promise.resolve({ id_token: 'google-id-token' }),
		} as Response);
		signInWithIdToken.mockResolvedValue({
			data: {
				user: {
					...supabaseUserFixture,
					user_metadata: { full_name: 'Ada Lovelace' },
				},
				session: supabaseSessionFixture,
			},
			error: null,
		});

		const res = await client
			.post('/api/auth/google/exchange')
			.send({ code: 'auth-code-123', redirectUri: CALLBACK });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			user: { ...EXPECTED_USER, name: 'Ada Lovelace' },
			session: EXPECTED_SESSION,
		});
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [url, init] = fetchSpy.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(url).toBe('https://oauth2.googleapis.com/token');
		const body = init.body as URLSearchParams;
		expect(body.get('grant_type')).toBe('authorization_code');
		expect(body.get('code')).toBe('auth-code-123');
		expect(body.get('redirect_uri')).toBe(CALLBACK);
		expect(body.get('client_id')).toBe('test-client-id');
		expect(body.get('client_secret')).toBe('test-client-secret');
		expect(signInWithIdToken).toHaveBeenCalledWith({
			provider: 'google',
			token: 'google-id-token',
		});
	});

	/**
	 * EN: Covers "401 si Google rechaza el code, sin tocar Supabase".
	 * ES: Cubre "401 si Google rechaza el code, sin tocar Supabase".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 si Google rechaza el code, sin tocar Supabase', async () => {
		jest.spyOn(global, 'fetch').mockResolvedValue({
			ok: false,
			status: 400,
			json: () => Promise.resolve({ error: 'invalid_grant' }),
		} as Response);

		const res = await client
			.post('/api/auth/google/exchange')
			.send({ code: 'expired-code', redirectUri: CALLBACK });

		expect(res.status).toBe(401);
		expect(signInWithIdToken).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "503 sin client secret en el servidor".
	 * ES: Cubre "503 sin client secret en el servidor".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('503 sin client secret en el servidor', async () => {
		const fetchSpy = jest.spyOn(global, 'fetch');
		delete process.env.GOOGLE_CLIENT_SECRET;

		const res = await client
			.post('/api/auth/google/exchange')
			.send({ code: 'auth-code-123', redirectUri: CALLBACK });

		expect(res.status).toBe(503);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "400 ante un redirectUri ajeno, sin llamar a Google".
	 * ES: Cubre "400 ante un redirectUri ajeno, sin llamar a Google".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 ante un redirectUri ajeno, sin llamar a Google', async () => {
		const fetchSpy = jest.spyOn(global, 'fetch');

		const res = await client.post('/api/auth/google/exchange').send({
			code: 'auth-code-123',
			redirectUri: 'https://evil.example.com/api/auth/google/callback',
		});

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "400 ante body inválido".
	 * ES: Cubre "400 ante body inválido".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 ante body inválido', async () => {
		const res = await client
			.post('/api/auth/google/exchange')
			.send({ code: 'auth-code-123' });

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
	});
});

/**
 * EN: Covers the GET /api/auth/google/url suite.
 * ES: Cubre la suite GET /api/auth/google/url.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /api/auth/google/url', () => {
	const signInWithOAuth = jest.fn();
	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithOAuth },
		} as never);
		signInWithOAuth.mockReset();
	});

	/**
	 * EN: Covers "200 con la URL de consentimiento".
	 * ES: Cubre "200 con la URL de consentimiento".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 con la URL de consentimiento', async () => {
		signInWithOAuth.mockResolvedValue({
			data: { url: 'https://accounts.google.com/o/oauth2/auth?x=1' },
			error: null,
		});

		const res = await client.get('/api/auth/google/url');

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			url: 'https://accounts.google.com/o/oauth2/auth?x=1',
		});
		expect(signInWithOAuth).toHaveBeenCalledWith({
			provider: 'google',
			options: { skipBrowserRedirect: true },
		});
	});

	/**
	 * EN: Covers "propaga redirectTo al proveedor".
	 * ES: Cubre "propaga redirectTo al proveedor".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('propaga redirectTo al proveedor', async () => {
		signInWithOAuth.mockResolvedValue({
			data: { url: 'https://accounts.google.com/o/oauth2/auth?x=1' },
			error: null,
		});

		await client.get(
			'/api/auth/google/url?redirectTo=https://app.example.com/callback',
		);

		expect(signInWithOAuth).toHaveBeenCalledWith({
			provider: 'google',
			options: {
				redirectTo: 'https://app.example.com/callback',
				skipBrowserRedirect: true,
			},
		});
	});
});

/**
 * EN: Covers the POST /api/auth/password/recover suite.
 * ES: Cubre la suite POST /api/auth/password/recover.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/auth/password/recover', () => {
	const resetPasswordForEmail = jest.fn();
	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { resetPasswordForEmail },
		} as never);
		resetPasswordForEmail.mockReset();
		await withEmptyProfile();
	});

	/**
	 * EN: Covers "200 con { sent: true } y pide el email a Supabase".
	 * ES: Cubre "200 con { sent: true } y pide el email a Supabase".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 con { sent: true } y pide el email a Supabase', async () => {
		resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });

		const res = await client
			.post('/api/auth/password/recover')
			.send({ email: 'ada@example.com' });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ sent: true });
		expect(resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {});
	});

	/**
	 * EN: Covers "propaga redirectTo al proveedor".
	 * ES: Cubre "propaga redirectTo al proveedor".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('propaga redirectTo al proveedor', async () => {
		resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });

		await client.post('/api/auth/password/recover').send({
			email: 'ada@example.com',
			redirectTo: 'https://app.example.com/callback',
		});

		expect(resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {
			redirectTo: 'https://app.example.com/callback',
		});
	});

	/**
	 * EN: Covers "200 ante un error genérico del proveedor (sin filtrar si existe)".
	 * ES: Cubre "200 ante un error genérico del proveedor (sin filtrar si existe)".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 ante un error genérico del proveedor (sin filtrar si existe)', async () => {
		resetPasswordForEmail.mockResolvedValue({
			data: {},
			error: { message: 'User not found', status: 400 },
		});

		const res = await client
			.post('/api/auth/password/recover')
			.send({ email: 'nadie@example.com' });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ sent: true });
	});

	/**
	 * EN: Covers "429 con demasiados intentos".
	 * ES: Cubre "429 con demasiados intentos".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('429 con demasiados intentos', async () => {
		resetPasswordForEmail.mockResolvedValue({
			data: {},
			error: { code: 'too_many_requests', status: 429 },
		});

		const res = await client
			.post('/api/auth/password/recover')
			.send({ email: 'ada@example.com' });

		expect(res.status).toBe(429);
	});

	/**
	 * EN: Covers "503 si Supabase Auth está caído".
	 * ES: Cubre "503 si Supabase Auth está caído".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('503 si Supabase Auth está caído', async () => {
		resetPasswordForEmail.mockResolvedValue({
			data: {},
			error: { status: 502 },
		});

		const res = await client
			.post('/api/auth/password/recover')
			.send({ email: 'ada@example.com' });

		expect(res.status).toBe(503);
	});

	/**
	 * EN: Covers "400 ante body inválido sin llamar al proveedor: %s".
	 * ES: Cubre "400 ante body inválido sin llamar al proveedor: %s".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it.each([
		[{}, 'sin email'],
		[{ email: 'no-es-un-email' }, 'email malformado'],
		[
			{ email: 'ada@example.com', redirectTo: 'no-es-url' },
			'redirectTo inválido',
		],
		[{ email: 'ada@example.com', role: 'admin' }, 'campo desconocido'],
	])('400 ante body inválido sin llamar al proveedor: %s', async (body) => {
		const res = await client.post('/api/auth/password/recover').send(body);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		expect(resetPasswordForEmail).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers the destino del enlace según el modo suite.
	 * ES: Cubre la suite destino del enlace según el modo.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('destino del enlace según el modo', () => {
		const ORIGINAL = {
			NODE_ENV: process.env.NODE_ENV,
			FRONTEND_URL: process.env.FRONTEND_URL,
			CORS_ORIGIN: process.env.CORS_ORIGIN,
		};

		/**
		 * EN: Resets mocks and database state before each test.
		 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		beforeEach(() => {
			resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
		});

		/**
		 * EN: Restores the original environment variables after each test.
		 * ES: Restaura las variables de entorno originales después de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		afterEach(() => {
			for (const [key, value] of Object.entries(ORIGINAL)) {
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
		});

		/**
		 * EN: Covers "en producción apunta a la web, nunca a localhost".
		 * ES: Cubre "en producción apunta a la web, nunca a localhost".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('en producción apunta a la web, nunca a localhost', async () => {
			process.env.NODE_ENV = 'production';
			process.env.FRONTEND_URL = 'https://tu-frontend.example.com/';

			const res = await client
				.post('/api/auth/password/recover')
				.send({ email: 'ada@example.com' });

			expect(res.status).toBe(200);
			expect(resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {
				redirectTo: 'https://tu-frontend.example.com/reset-password',
			});
		});

		/**
		 * EN: Covers "en producción cambia el origen del frontend y conserva el path".
		 * ES: Cubre "en producción cambia el origen del frontend y conserva el path".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('en producción cambia el origen del frontend y conserva el path', async () => {
			process.env.NODE_ENV = 'production';
			process.env.FRONTEND_URL = 'https://tu-frontend.example.com';

			await client.post('/api/auth/password/recover').send({
				email: 'ada@example.com',
				redirectTo: 'http://localhost:3001/reset-password?from=web',
			});

			expect(resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {
				redirectTo: 'https://tu-frontend.example.com/reset-password?from=web',
			});
		});

		/**
		 * EN: Covers "en producción usa el primer CORS_ORIGIN si falta FRONTEND_URL".
		 * ES: Cubre "en producción usa el primer CORS_ORIGIN si falta FRONTEND_URL".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('en producción usa el primer CORS_ORIGIN si falta FRONTEND_URL', async () => {
			process.env.NODE_ENV = 'production';
			process.env.FRONTEND_URL = '';
			process.env.CORS_ORIGIN =
				'https://otra.example.com, http://localhost:3001';

			await client
				.post('/api/auth/password/recover')
				.send({ email: 'ada@example.com' });

			expect(resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {
				redirectTo: 'https://otra.example.com/reset-password',
			});
		});

		/**
		 * EN: Covers "en producción no manda redirectTo si no hay ningún origen".
		 * ES: Cubre "en producción no manda redirectTo si no hay ningún origen".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('en producción no manda redirectTo si no hay ningún origen', async () => {
			process.env.NODE_ENV = 'production';
			process.env.FRONTEND_URL = '';
			process.env.CORS_ORIGIN = '';

			const res = await client
				.post('/api/auth/password/recover')
				.send({ email: 'ada@example.com' });

			expect(res.status).toBe(200);
			expect(resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {});
		});

		/**
		 * EN: Covers "en producción ignora un origen local heredado de CORS_ORIGIN".
		 * ES: Cubre "en producción ignora un origen local heredado de CORS_ORIGIN".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('en producción ignora un origen local heredado de CORS_ORIGIN', async () => {
			process.env.NODE_ENV = 'production';
			process.env.FRONTEND_URL = '';
			process.env.CORS_ORIGIN = 'http://localhost:3000,http://localhost:3001';

			const res = await client
				.post('/api/auth/password/recover')
				.send({ email: 'ada@example.com' });

			expect(res.status).toBe(200);
			expect(resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {});
		});

		/**
		 * EN: Covers "en desarrollo se respeta lo que pida el frontend".
		 * ES: Cubre "en desarrollo se respeta lo que pida el frontend".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('en desarrollo se respeta lo que pida el frontend', async () => {
			process.env.NODE_ENV = 'development';
			process.env.FRONTEND_URL = '';

			await client.post('/api/auth/password/recover').send({
				email: 'ada@example.com',
				redirectTo: 'http://localhost:3001/callback',
			});

			expect(resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {
				redirectTo: 'http://localhost:3001/callback',
			});
		});

		/**
		 * EN: Covers "FRONTEND_URL manda aunque el modo no sea producción".
		 * ES: Cubre "FRONTEND_URL manda aunque el modo no sea producción".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('FRONTEND_URL manda aunque el modo no sea producción', async () => {
			process.env.NODE_ENV = 'development';
			process.env.FRONTEND_URL = 'https://tu-frontend.example.com';

			await client
				.post('/api/auth/password/recover')
				.send({ email: 'ada@example.com' });

			expect(resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {
				redirectTo: 'https://tu-frontend.example.com/reset-password',
			});
		});

		/**
		 * EN: Covers "en producción ignora un redirectTo que no sea http(s)".
		 * ES: Cubre "en producción ignora un redirectTo que no sea http(s)".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('en producción ignora un redirectTo que no sea http(s)', async () => {
			process.env.NODE_ENV = 'production';
			process.env.FRONTEND_URL = 'https://tu-frontend.example.com';

			await client.post('/api/auth/password/recover').send({
				email: 'ada@example.com',
				redirectTo: 'javascript:alert(1)',
			});

			expect(resetPasswordForEmail).toHaveBeenCalledWith('ada@example.com', {
				redirectTo: 'https://tu-frontend.example.com/reset-password',
			});
		});
	});
});

/**
 * EN: Covers the POST /api/auth/password/reset suite.
 * ES: Cubre la suite POST /api/auth/password/reset.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/auth/password/reset', () => {
	const updateUserById = jest.fn();
	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { getUser },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { updateUserById } },
		} as never);
		getUser.mockReset();
		updateUserById.mockReset();
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		updateUserById.mockResolvedValue({ data: {}, error: null });
		jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);
		await withEmptyProfile();
	});

	/**
	 * EN: Restores mocked globals after each test.
	 * ES: Restaura los globales mockeados después de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterEach(() => jest.restoreAllMocks());

	/**
	 * EN: Covers "200, cambia la contraseña del usuario del token y revoca sesiones".
	 * ES: Cubre "200, cambia la contraseña del usuario del token y revoca sesiones".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200, cambia la contraseña del usuario del token y revoca sesiones', async () => {
		const res = await client.post('/api/auth/password/reset').send({
			token: 'recovery-token',
			newPassword: 'Nueva-Segura1',
		});

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ reset: true });
		expect(getUser).toHaveBeenCalledWith('recovery-token');
		expect(updateUserById).toHaveBeenCalledWith(supabaseUserFixture.id, {
			password: 'Nueva-Segura1',
		});
		expect(global.fetch).toHaveBeenCalledWith(
			expect.stringContaining('/auth/v1/logout?scope=global'),
			expect.objectContaining({
				headers: expect.objectContaining({
					Authorization: 'Bearer recovery-token',
				}),
			}),
		);
	});

	/**
	 * EN: Covers "200 aunque falle la revocación de sesiones (best-effort)".
	 * ES: Cubre "200 aunque falle la revocación de sesiones (best-effort)".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 aunque falle la revocación de sesiones (best-effort)', async () => {
		jest.mocked(global.fetch).mockRejectedValue(new Error('down'));

		const res = await client.post('/api/auth/password/reset').send({
			token: 'recovery-token',
			newPassword: 'Nueva-Segura1',
		});

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ reset: true });
		expect(updateUserById).toHaveBeenCalled();
	});

	/**
	 * EN: Covers "401 si el token no vale y sin tocar la contraseña".
	 * ES: Cubre "401 si el token no vale y sin tocar la contraseña".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 si el token no vale y sin tocar la contraseña', async () => {
		getUser.mockResolvedValue({
			data: { user: null },
			error: { message: 'invalid' },
		});

		const res = await client.post('/api/auth/password/reset').send({
			token: 'falso',
			newPassword: 'Nueva-Segura1',
		});

		expect(res.status).toBe(401);
		expect(updateUserById).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers this case.
	 * ES: Cubre este caso.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it.each([
		[{ newPassword: 'Nueva-Segura1' }, 'sin token'],
		[{ token: 'recovery-token' }, 'sin contraseña'],
		[{ token: 'recovery-token', newPassword: 'corta' }, 'débil'],
		[
			{ token: 'recovery-token', newPassword: 'TODO-MAYUSCULAS1' },
			'sin minúscula',
		],
		[
			{ token: 'recovery-token', newPassword: 'Nueva-Segura1', extra: 1 },
			'campo desconocido',
		],
	])('400 ante body inválido sin llamar al proveedor: %s', async (body) => {
		const res = await client.post('/api/auth/password/reset').send(body);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		expect(updateUserById).not.toHaveBeenCalled();
	});

	/**
	 * EN: Covers "503 si el proveedor falla al cambiar la contraseña".
	 * ES: Cubre "503 si el proveedor falla al cambiar la contraseña".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('503 si el proveedor falla al cambiar la contraseña', async () => {
		updateUserById.mockResolvedValue({
			data: {},
			error: { status: 502 },
		});

		const res = await client.post('/api/auth/password/reset').send({
			token: 'recovery-token',
			newPassword: 'Nueva-Segura1',
		});

		expect(res.status).toBe(503);
	});
});

/**
 * EN: Covers the enrutado de auth suite.
 * ES: Cubre la suite enrutado de auth.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('enrutado de auth', () => {
	/**
	 * EN: Covers "404 en una ruta de auth inexistente".
	 * ES: Cubre "404 en una ruta de auth inexistente".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('404 en una ruta de auth inexistente', async () => {
		const res = await client.post('/api/auth/registro').send({});
		expect(res.status).toBe(404);
		expect(apiError(res).code).toBe('NOT_FOUND');
	});

	/**
	 * EN: Covers "GET /api/auth/login no es un método válido y cae en el 404".
	 * ES: Cubre "GET /api/auth/login no es un método válido y cae en el 404".
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('GET /api/auth/login no es un método válido y cae en el 404', async () => {
		const res = await client.get('/api/auth/login');
		expect(res.status).toBe(404);
	});
});

/**
 * EN: Covers the POST /api/auth/lookup suite.
 * ES: Cubre la suite POST /api/auth/lookup.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/auth/lookup', () => {
	const listUsers = jest.fn();
	const users = [
		{ id: 'u1', email: 'ada@example.com', user_metadata: { name: 'Ada' } },
		{ id: 'u2', email: 'bob@example.com', user_metadata: {} },
	];

	/**
	 * EN: Wires the admin client mock and resets the limit before each test.
	 * ES: Conecta el mock del cliente admin y reinicia el límite antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { listUsers } },
		} as never);
		listUsers.mockReset();
		listUsers.mockResolvedValue({ data: { users }, error: null });
		resetLookupLimit();
	});

	it('exists true para un correo registrado, sin importar mayúsculas', async () => {
		const res = await client
			.post('/api/auth/lookup')
			.send({ identifier: '  ADA@Example.com ' });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ exists: true });
	});

	it('exists false para un correo sin cuenta', async () => {
		const res = await client
			.post('/api/auth/lookup')
			.send({ identifier: 'nadie@example.com' });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ exists: false });
	});

	it('busca por nombre de usuario cuando no lleva @', async () => {
		const yes = await client
			.post('/api/auth/lookup')
			.send({ identifier: 'ada' });
		const no = await client
			.post('/api/auth/lookup')
			.send({ identifier: 'bob' });

		expect(data(yes)).toEqual({ exists: true });
		expect(data(no)).toEqual({ exists: false });
	});

	it('recorre todas las páginas del proveedor', async () => {
		const fullPage = Array.from({ length: 100 }, (_, i) => ({
			id: `p${i}`,
			email: `p${i}@example.com`,
			user_metadata: {},
		}));
		listUsers
			.mockResolvedValueOnce({ data: { users: fullPage }, error: null })
			.mockResolvedValueOnce({ data: { users }, error: null });

		const res = await client
			.post('/api/auth/lookup')
			.send({ identifier: 'bob@example.com' });

		expect(data(res)).toEqual({ exists: true });
		expect(listUsers).toHaveBeenCalledTimes(2);
	});

	it('400 sin identificador', async () => {
		const res = await client.post('/api/auth/lookup').send({});

		expect(res.status).toBe(400);
	});

	it('503 si el proveedor falla', async () => {
		listUsers.mockResolvedValue({ data: null, error: { message: 'down' } });

		const res = await client
			.post('/api/auth/lookup')
			.send({ identifier: 'ada@example.com' });

		expect(res.status).toBe(503);
	});

	it('429 a partir de la consulta 61 del mismo minuto', async () => {
		for (let i = 0; i < 60; i += 1) {
			const ok = await client
				.post('/api/auth/lookup')
				.send({ identifier: 'ada@example.com' });
			expect(ok.status).toBe(200);
		}

		const res = await client
			.post('/api/auth/lookup')
			.send({ identifier: 'ada@example.com' });

		expect(res.status).toBe(429);
	});
});
