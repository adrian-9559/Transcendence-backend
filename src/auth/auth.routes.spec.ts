import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
	getUserScopedClient,
} from '../supabase/supabase.client';
import {
	stubProfilesTable,
	supabaseSessionFixture,
	supabaseUserFixture,
} from '../testing/supabase.fixtures';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
	getUserScopedClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

const signInWithPassword = jest.fn();
const getUser = jest.fn();
const signUp = jest.fn();
const deleteUser = jest.fn();

/** Cablea el cliente con ámbito con una tabla profiles vacía. */
function withEmptyProfile() {
	const profiles = stubProfilesTable();
	jest.mocked(getUserScopedClient).mockReturnValue(profiles.client as never);
	return profiles;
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

describe('POST /api/auth/login', () => {
	beforeEach(() => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser },
		} as never);
		signInWithPassword.mockReset();
		getUser.mockReset();
		withEmptyProfile();
	});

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

	it('429 con demasiados intentos', async () => {
		signInWithPassword.mockResolvedValue({
			data: { user: null, session: null },
			error: { code: 'too_many_requests', status: 429 },
		});

		await client.post('/api/auth/login').send(VALID_BODY);
		expect(signInWithPassword).toHaveBeenCalled();
	});

	it('503 si Supabase Auth está caído', async () => {
		signInWithPassword.mockResolvedValue({
			data: { user: null, session: null },
			error: { status: 502 },
		});

		const res = await client.post('/api/auth/login').send(VALID_BODY);
		expect(res.status).toBe(503);
	});

	it.each([
		[{ password: 'secreto' }, 'falta el email'],
		[{ email: 'ada@example.com' }, 'falta la contraseña'],
		[{ email: 'no-es-un-email', password: 'x' }, 'email malformado'],
		[{ email: 'ada@example.com', password: '' }, 'contraseña vacía'],
		[{ ...VALID_BODY, role: 'admin' }, 'campo desconocido'],
	])('400 ante body inválido: %s', async (body) => {
		const res = await client.post('/api/auth/login').send(body);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		expect(Array.isArray(apiError(res).details)).toBe(true);
		expect(signInWithPassword).not.toHaveBeenCalled();
	});

	it('400 ante JSON malformado', async () => {
		const res = await client
			.post('/api/auth/login')
			.set('Content-Type', 'application/json')
			.send('{"email":');

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
	});
});

describe('POST /api/auth/register', () => {
	beforeEach(() => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser, signUp },
		} as never);
		signUp.mockReset();
	});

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

describe('POST /api/auth/logout', () => {
	const fetchMock = () =>
		jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);

	afterEach(() => jest.restoreAllMocks());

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

	it('funciona sin body (scope local por defecto)', async () => {
		fetchMock();

		const res = await client
			.post('/api/auth/logout')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ scope: 'local' });
	});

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

	it('400 ante un scope desconocido sin llamar al proveedor', async () => {
		const spy = fetchMock();

		const res = await client
			.post('/api/auth/logout')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ scope: 'others' });

		expect(res.status).toBe(400);
		expect(spy).not.toHaveBeenCalled();
	});

	it('401 sin cabecera Authorization', async () => {
		const spy = fetchMock();

		const res = await client.post('/api/auth/logout').send({});

		expect(res.status).toBe(401);
		expect(spy).not.toHaveBeenCalled();
	});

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

describe('GET /api/auth/me', () => {
	beforeEach(() => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser },
		} as never);
		getUser.mockReset();
		withEmptyProfile();
	});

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

	it('401 sin cabecera Authorization', async () => {
		const res = await client.get('/api/auth/me');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
	});

	it('401 con un esquema que no sea Bearer', async () => {
		const res = await client
			.get('/api/auth/me')
			.set('Authorization', 'Basic abc');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Expected format is "Bearer <token>"');
	});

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

describe('DELETE /api/auth/account', () => {
	beforeEach(() => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { deleteUser } },
		} as never);
		getUser.mockReset();
		deleteUser.mockReset();
		withEmptyProfile();
	});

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

	it('401 sin cabecera Authorization y sin tocar el admin', async () => {
		const res = await client.delete('/api/auth/account');

		expect(res.status).toBe(401);
		expect(deleteUser).not.toHaveBeenCalled();
	});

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
	});
});

describe('GET /api/auth/settings', () => {
	const withRow = (row: unknown) => {
		const profiles = stubProfilesTable();
		profiles.maybeSingle.mockResolvedValue({ data: row, error: null });
		jest.mocked(getUserScopedClient).mockReturnValue(profiles.client as never);
		return profiles;
	};

	beforeEach(() => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser },
		} as never);
		getUser.mockReset();
		withRow(null);
	});

	it('devuelve los ajustes guardados del portador del token', async () => {
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		withRow({
			theme: 'lime',
			avatar_shape: 'Star',
			avatar_eyes: 'Rings',
		});

		const res = await client
			.get('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			theme: 'lime',
			avatar: { shape: 'Star', eyes: 'Rings' },
		});
	});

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

	it('401 sin cabecera Authorization', async () => {
		const res = await client.get('/api/auth/settings');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
	});
});

describe('PATCH /api/auth/settings', () => {
	const withRow = (row: unknown, written?: unknown) => {
		const profiles = stubProfilesTable();
		profiles.maybeSingle.mockResolvedValue({ data: row, error: null });
		profiles.single.mockResolvedValue({
			data: written ?? row,
			error: null,
		});
		jest.mocked(getUserScopedClient).mockReturnValue(profiles.client as never);
		return profiles;
	};

	beforeEach(() => {
		getUser.mockResolvedValue({
			data: { user: supabaseUserFixture },
			error: null,
		});
		withRow(null);
	});

	it('200 y guarda los ajustes enviados', async () => {
		const profiles = withRow(null, {
			theme: 'acid',
			avatar_shape: null,
			avatar_eyes: null,
		});

		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ theme: 'acid' });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ theme: 'acid', avatar: null });
		expect(profiles.upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				user_id: supabaseUserFixture.id,
				theme: 'acid',
			}),
			{ onConflict: 'user_id' },
		);
	});

	it('400 sin body: el objeto vacío no cumple el mínimo de un campo', async () => {
		const profiles = withRow(null);

		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc');

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		expect(profiles.from).not.toHaveBeenCalled();
	});

	it('acepta un avatar completo', async () => {
		withRow(null, {
			theme: null,
			avatar_shape: 'Pill',
			avatar_eyes: 'Dots',
		});

		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc')
			.send({ avatar: { shape: 'Pill', eyes: 'Dots' } });

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({
			avatar: { shape: 'Pill', eyes: 'Dots' },
		});
	});

	it.each([
		[{}, 'body vacío'],
		[{ theme: 'infrared' }, 'tema desconocido'],
		[{ avatar: { shape: 'Octagon', eyes: 'Dots' } }, 'forma desconocida'],
		[{ avatar: { shape: 'Cube' } }, 'avatar incompleto'],
		[{ theme: 'cyan', motion: 'reduced' }, 'campo desconocido'],
	])('400 ante body inválido: %s', async (body) => {
		const profiles = withRow(null);

		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer access-token-abc')
			.send(body);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
		expect(profiles.from).not.toHaveBeenCalled();
	});

	it('401 sin cabecera Authorization y sin llamar al proveedor', async () => {
		const profiles = withRow(null);

		const res = await client
			.patch('/api/auth/settings')
			.send({ theme: 'cyan' });

		expect(res.status).toBe(401);
		expect(profiles.from).not.toHaveBeenCalled();
	});

	it('401 si el proveedor rechaza el token', async () => {
		getUser.mockResolvedValue({
			data: { user: null },
			error: { message: 'invalid' },
		});
		const profiles = withRow(null);

		const res = await client
			.patch('/api/auth/settings')
			.set('Authorization', 'Bearer invalido')
			.send({ theme: 'cyan' });

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Invalid or expired token');
		expect(profiles.from).not.toHaveBeenCalled();
	});
});

describe('enrutado de auth', () => {
	it('404 en una ruta de auth inexistente', async () => {
		const res = await client.post('/api/auth/registro').send({});
		expect(res.status).toBe(404);
		expect(apiError(res).code).toBe('NOT_FOUND');
	});

	it('GET /api/auth/login no es un método válido y cae en el 404', async () => {
		const res = await client.get('/api/auth/login');
		expect(res.status).toBe(404);
	});
});
