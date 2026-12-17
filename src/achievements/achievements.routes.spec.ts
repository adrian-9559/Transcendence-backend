import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import { getSupabaseClient } from '../supabase/supabase.client';
import { supabaseUserFixture } from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';
import type { AchievementsListResponse } from '../models';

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
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

/**
 * EN: Wires the auth mock so the bearer belongs to ME.
 * ES: Conecta el mock de autenticación para que el portador sea ME.
 * @returns EN: Nothing. / ES: Nada.
 */
function wireMe() {
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: ME } },
		error: null,
	});
	jest.mocked(getSupabaseClient).mockReturnValue({
		auth: { getUser },
	} as never);
}

let testDb: TestDatabase;

/**
 * EN: Creates the test database and the pilot auth users once.
 * ES: Crea la base de datos de prueba y los usuarios de autenticación una vez.
 * @returns EN: Nothing. / ES: Nada.
 */
beforeAll(async () => {
	testDb = await createTestDatabase();
	await createAuthUser(testDb.sql, ME);
	await createAuthUser(testDb.sql, THEM);
	useTestDatabase(testDb);
});

/**
 * EN: Closes the test database after the suite.
 * ES: Cierra la base de datos de prueba tras la suite.
 * @returns EN: Nothing. / ES: Nada.
 */
afterAll(async () => {
	await closeTestDatabase();
	await testDb.close();
});

/**
 * EN: Resets auth mocks and clears progress and matches before each test.
 * ES: Reinicia los mocks de autenticación y limpia progreso y partidas antes de cada test.
 * @returns EN: Nothing. / ES: Nada.
 */
beforeEach(async () => {
	getUser.mockReset();
	await testDb.sql`delete from achievement_progress`;
	await testDb.sql`delete from matches`;
});

/**
 * EN: Groups the GET /api/achievements cases.
 * ES: Agrupa los casos de GET /api/achievements.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /api/achievements', () => {
	/**
	 * EN: Rejects requests without Authorization header.
	 * ES: Rechaza las peticiones sin cabecera Authorization.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		wireMe();

		const res = await client.get('/api/achievements');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
	});

	/**
	 * EN: Returns the whole catalog at zero without progress.
	 * ES: Devuelve el catálogo entero a cero sin progreso.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 con el catálogo entero a 0 sin progreso', async () => {
		wireMe();

		const res = await client.get('/api/achievements').set(AUTH);

		expect(res.status).toBe(200);
		const body = data<AchievementsListResponse>(res);
		expect(body.achievements).toHaveLength(13);
		expect(body.achievements.map((a) => a.code)).toEqual([
			'ACH-001',
			'ACH-002',
			'ACH-003',
			'ACH-004',
			'ACH-005',
			'ACH-006',
			'ACH-007',
			'ACH-008',
			'ACH-009',
			'ACH-010',
			'ACH-011',
			'ACH-012',
			'ACH-013',
		]);
		for (const achievement of body.achievements) {
			expect(achievement.value).toBe(0);
			expect(achievement.updatedAt).toBeUndefined();
		}
		expect(body.achievements[0]).toMatchObject({
			code: 'ACH-001',
			title: 'The Fast and the Furious',
			tiers: [1000, 1500, 2000],
			unit: 'U/S',
			scope: 'global',
			mode: null,
			metric: 'maxSpeed',
		});
		expect(body.achievements[1]).toMatchObject({
			code: 'ACH-002',
			scope: 'match',
			mode: 'landing',
			metric: 'avgSpeed',
		});
	});

	/**
	 * EN: Returns the pilot progress on top with updatedAt.
	 * ES: Devuelve el progreso del piloto encima con updatedAt.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 con el progreso del piloto encima y updatedAt', async () => {
		wireMe();
		await testDb.sql`insert into achievement_progress (user_id, code, value)
			values (${ME}, 'ACH-001', '1840')`;

		const res = await client.get('/api/achievements').set(AUTH);

		expect(res.status).toBe(200);
		const body = data<AchievementsListResponse>(res);
		const first = body.achievements.find((a) => a.code === 'ACH-001');
		expect(first?.value).toBe(1840);
		expect(first?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
		const second = body.achievements.find((a) => a.code === 'ACH-002');
		expect(second?.value).toBe(0);
		expect(second?.updatedAt).toBeUndefined();
	});

	/**
	 * EN: Hides another pilot progress via RLS.
	 * ES: Oculta el progreso de otro piloto vía RLS.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('no enseña el progreso de otro piloto (RLS)', async () => {
		wireMe();
		await testDb.sql`insert into achievement_progress (user_id, code, value)
			values (${THEM}, 'ACH-001', '2000')`;

		const res = await client.get('/api/achievements').set(AUTH);

		expect(res.status).toBe(200);
		const body = data<AchievementsListResponse>(res);
		expect(body.achievements.find((a) => a.code === 'ACH-001')?.value).toBe(0);
	});

	/**
	 * EN: ?userId= returns another pilot progress with its pilot id.
	 * ES: ?userId= devuelve el progreso de otro piloto con su id.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('?userId= devuelve los logros de otro piloto', async () => {
		wireMe();
		await testDb.sql`insert into achievement_progress (user_id, code, value)
			values (${THEM}, 'ACH-011', '7')`;

		const res = await client
			.get(`/api/achievements?userId=${THEM}`)
			.set(AUTH);

		expect(res.status).toBe(200);
		const body = data<AchievementsListResponse>(res);
		expect(body.pilot?.id).toBe(THEM);
		expect(body.achievements.find((a) => a.code === 'ACH-011')?.value).toBe(7);
	});

	/**
	 * EN: Omits inactive achievements without breaking saved progress.
	 * ES: Omite los logros inactivos sin romper el progreso guardado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('omite los logros inactivos sin romper el progreso guardado', async () => {
		wireMe();
		await testDb.sql`insert into achievement_progress (user_id, code, value)
			values (${ME}, 'ACH-009', '600000')`;
		await testDb.sql`update achievements set active = false where code = 'ACH-009'`;
		try {
			const res = await client.get('/api/achievements').set(AUTH);

			expect(res.status).toBe(200);
			const body = data<AchievementsListResponse>(res);
			expect(body.achievements).toHaveLength(12);
			expect(
				body.achievements.find((a) => a.code === 'ACH-009'),
			).toBeUndefined();
		} finally {
			await testDb.sql`update achievements set active = true where code = 'ACH-009'`;
		}
	});
});
