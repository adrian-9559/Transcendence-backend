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

const getUser = jest.fn();
const upload = jest.fn();
const remove = jest.fn();
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

/**
 * EN: Wires mocked auth and storage upload and removal.
 * ES: Conecta los dobles de auth y subida y borrado de almacenamiento.
 * @returns EN: Nothing. / ES: Nada.
 */
function wireStorage() {
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: ME } },
		error: null,
	});
	upload.mockResolvedValue({ data: { path: `${ME}/nueva.png` }, error: null });
	remove.mockResolvedValue({ data: {}, error: null });
	jest.mocked(getSupabaseClient).mockReturnValue({
		auth: { getUser },
	} as never);
	jest.mocked(getSupabaseAdminClient).mockReturnValue({
		storage: { from: jest.fn().mockReturnValue({ upload, remove }) },
	} as never);
}

let testDb: TestDatabase;

beforeAll(async () => {
	testDb = await createTestDatabase();
	await createAuthUser(testDb.sql, ME);
	useTestDatabase(testDb);
});

afterAll(async () => {
	await closeTestDatabase();
	await testDb.close();
});

beforeEach(async () => {
	getUser.mockReset();
	upload.mockReset();
	remove.mockReset();
	wireStorage();
	await testDb.sql`delete from profiles`;
});

/**
 * EN: Reads the stored avatar path of the test user.
 * ES: Lee la ruta de avatar guardada del usuario de prueba.
 * @returns EN: Stored path or null. / ES: Ruta guardada o null.
 */
async function avatarPath(): Promise<string | null> {
	const rows = await testDb.sql<{ avatar_url: string | null }[]>`
		select avatar_url from profiles where user_id = ${ME}
	`;
	return rows[0]?.avatar_url ?? null;
}

describe('POST /api/auth/avatar', () => {
	it('401 sin cabecera Authorization', async () => {
		const res = await client
			.post('/api/auth/avatar')
			.attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });

		expect(res.status).toBe(401);
		expect(upload).not.toHaveBeenCalled();
	});

	it('400 sin fichero', async () => {
		const res = await client.post('/api/auth/avatar').set(AUTH);

		expect(res.status).toBe(400);
		expect(upload).not.toHaveBeenCalled();
	});

	it('400 con MIME no permitido', async () => {
		const res = await client
			.post('/api/auth/avatar')
			.set(AUTH)
			.attach('file', Buffer.from('hola'), {
				filename: 'a.txt',
				contentType: 'text/plain',
			});

		expect(res.status).toBe(400);
		expect(upload).not.toHaveBeenCalled();
	});

	it('413 con fichero mayor de 2 MB', async () => {
		const big = Buffer.alloc(2 * 1024 * 1024 + 1, 0);

		const res = await client
			.post('/api/auth/avatar')
			.set(AUTH)
			.attach('file', big, { filename: 'a.png', contentType: 'image/png' });

		expect(res.status).toBe(413);
		expect(apiError(res).code).toBe('PAYLOAD_TOO_LARGE');
		expect(upload).not.toHaveBeenCalled();
	});

	it('200 sube la foto y guarda su ruta', async () => {
		const res = await client
			.post('/api/auth/avatar')
			.set(AUTH)
			.attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			avatarUrl: expect.stringContaining(`/avatars/${ME}/`),
		});
		expect(upload).toHaveBeenCalledTimes(1);
		const path = await avatarPath();
		expect(path).toMatch(new RegExp(`^${ME}/.+\\.png$`));
		expect(remove).not.toHaveBeenCalled();
	});

	it('200 reemplaza y borra la anterior', async () => {
		await testDb.sql`insert into profiles (user_id, avatar_url)
			values (${ME}, ${ME.concat('/vieja.png')})`;

		const res = await client
			.post('/api/auth/avatar')
			.set(AUTH)
			.attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });

		expect(res.status).toBe(200);
		expect(remove).toHaveBeenCalledWith([`${ME}/vieja.png`]);
		expect(await avatarPath()).not.toBe(`${ME}/vieja.png`);
	});

	it('200 aunque falle el borrado de la anterior', async () => {
		await testDb.sql`insert into profiles (user_id, avatar_url)
			values (${ME}, ${ME.concat('/vieja.png')})`;
		remove.mockResolvedValue({ data: null, error: { message: 'down' } });

		const res = await client
			.post('/api/auth/avatar')
			.set(AUTH)
			.attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });

		expect(res.status).toBe(200);
	});

	it('500 si falla la subida', async () => {
		upload.mockResolvedValue({ data: null, error: { message: 'down' } });

		const res = await client
			.post('/api/auth/avatar')
			.set(AUTH)
			.attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });

		expect(res.status).toBe(500);
		expect(await avatarPath()).toBeNull();
	});
});

describe('DELETE /api/auth/avatar', () => {
	it('401 sin cabecera Authorization', async () => {
		const res = await client.delete('/api/auth/avatar');

		expect(res.status).toBe(401);
	});

	it('200 quita la foto y borra el objeto', async () => {
		await testDb.sql`insert into profiles (user_id, avatar_url)
			values (${ME}, ${ME.concat('/vieja.png')})`;

		const res = await client.delete('/api/auth/avatar').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ avatarUrl: null });
		expect(remove).toHaveBeenCalledWith([`${ME}/vieja.png`]);
		expect(await avatarPath()).toBeNull();
	});

	it('200 idempotente sin foto', async () => {
		const res = await client.delete('/api/auth/avatar').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ avatarUrl: null });
		expect(remove).not.toHaveBeenCalled();
	});
});
