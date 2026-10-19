import { createApp } from '../src/app';
import { api, apiError, data } from '../src/testing/api.client';
import type {
	FriendsListResponse,
	LoginResponse,
	User,
	UserSettings,
} from '../src/models';

/**
 * E2E del login contra el Supabase real. Solo corre con credenciales de
 * un usuario de prueba en el entorno:
 *
 *   TEST_USER_EMAIL=ada@example.com
 *   TEST_USER_PASSWORD=secreto
 *
 * Sin ellas el bloque se salta, para no acoplar el CI a la nube ni meter
 * credenciales en el repo. El resto del contrato de auth (400, 401, 404)
 * ya está cubierto sin red en src/auth/auth.routes.spec.ts.
 */
const email = process.env.TEST_USER_EMAIL;
const password = process.env.TEST_USER_PASSWORD;
const hasCredentials = !!(email && password);
const describeIf = hasCredentials ? describe : describe.skip;

describeIf('Auth (e2e)', () => {
	const client = api(createApp());

	it('POST /api/auth/login con credenciales válidas devuelve usuario y sesión', async () => {
		const res = await client.post('/api/auth/login').send({ email, password });

		expect(res.status).toBe(200);
		const body = data<LoginResponse>(res);
		expect(body.user.email).toBe(email);
		expect(body.session.accessToken).toEqual(expect.any(String));
		expect(body.session.refreshToken).toEqual(expect.any(String));
	});

	it('el access token devuelto sirve para GET /api/auth/me', async () => {
		const login = await client
			.post('/api/auth/login')
			.send({ email, password });
		const { session } = data<LoginResponse>(login);

		const res = await client
			.get('/api/auth/me')
			.set('Authorization', `Bearer ${session.accessToken}`);

		expect(res.status).toBe(200);
		expect(data<User>(res).id).toBe(data<LoginResponse>(login).user.id);
	});

	it('POST /api/auth/login con contraseña incorrecta devuelve 401', async () => {
		const res = await client
			.post('/api/auth/login')
			.send({ email, password: 'contraseña-que-no-es' });

		expect(res.status).toBe(401);
		expect(apiError(res)).toEqual({
			code: 'INVALID_CREDENTIALS',
			message: 'Invalid email or password',
		});
	});

	it('GET /api/auth/me con token inventado devuelve 401', async () => {
		const res = await client
			.get('/api/auth/me')
			.set('Authorization', 'Bearer token.inventado.inventado');

		expect(res.status).toBe(401);
	});

	it('POST /api/auth/register con un email ya registrado devuelve 409 (no crea usuarios)', async () => {
		const res = await client.post('/api/auth/register').send({
			email,
			password: 'Otra-Contrasena1',
			name: 'Usuario de prueba e2e',
		});

		expect(res.status).toBe(409);
		expect(apiError(res)).toEqual({
			code: 'CONFLICT',
			message: 'This email is already registered',
		});
	});

	it('GET /api/auth/settings devuelve los ajustes sin modificar nada', async () => {
		const login = await client
			.post('/api/auth/login')
			.send({ email, password });
		const { session } = data<LoginResponse>(login);

		const res = await client
			.get('/api/auth/settings')
			.set('Authorization', `Bearer ${session.accessToken}`);

		expect(res.status).toBe(200);
		const settings = data<UserSettings>(res);
		expect(Object.keys(settings).sort()).toEqual(['avatar', 'theme']);
		expect('motion' in settings).toBe(false);
	});

	it('GET /api/friends devuelve los tres grupos sin modificar nada', async () => {
		const login = await client
			.post('/api/auth/login')
			.send({ email, password });
		const { session } = data<LoginResponse>(login);

		const res = await client
			.get('/api/friends')
			.set('Authorization', `Bearer ${session.accessToken}`);

		expect(res.status).toBe(200);
		const body = data<FriendsListResponse>(res);
		expect(Object.keys(body).sort()).toEqual([
			'friends',
			'incoming',
			'outgoing',
		]);
		for (const group of [body.friends, body.incoming, body.outgoing]) {
			expect(Array.isArray(group)).toBe(true);
		}
	});

	it('el logout invalida la sesión para GET /api/auth/me', async () => {
		const login = await client
			.post('/api/auth/login')
			.send({ email, password });
		const { accessToken } = data<LoginResponse>(login);
		const auth = { Authorization: `Bearer ${accessToken}` };

		const logout = await client.post('/api/auth/logout').set(auth).send({});
		expect(logout.status).toBe(200);

		const me = await client.get('/api/auth/me').set(auth);
		expect(me.status).toBe(401);
	});
});
