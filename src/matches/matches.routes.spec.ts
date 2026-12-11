import { createApp } from '../app';
import { api, data } from '../testing/api.client';
import { getSupabaseClient } from '../supabase/supabase.client';
import { supabaseUserFixture } from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';
import type { AchievementsListResponse, RecordMatchResponse } from '../models';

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
 * EN: Creates the test database and the auth user once.
 * ES: Crea la base de datos de prueba y el usuario de autenticación una vez.
 * @returns EN: Nothing. / ES: Nada.
 */
beforeAll(async () => {
	testDb = await createTestDatabase();
	await createAuthUser(testDb.sql, ME);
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
 * EN: Resets auth mocks and clears matches and progress before each test.
 * ES: Reinicia los mocks de autenticación y limpia partidas y progreso antes de cada test.
 * @returns EN: Nothing. / ES: Nada.
 */
beforeEach(async () => {
	getUser.mockReset();
	await testDb.sql`delete from achievement_progress`;
	await testDb.sql`delete from matches`;
});

/**
 * EN: Reads the current progress value of an achievement via the API.
 * ES: Lee el valor actual de progreso de un logro vía la API.
 * @param code EN: Achievement code to look up. / ES: Código del logro a buscar.
 * @returns EN: Progress value or -1 when missing. / ES: Valor de progreso o -1 si falta.
 */
async function progressOf(code: string): Promise<number> {
	const res = await client.get('/api/achievements').set(AUTH);
	const body = data<AchievementsListResponse>(res);
	return body.achievements.find((a) => a.code === code)?.value ?? -1;
}

/**
 * EN: Groups the POST /api/matches cases.
 * ES: Agrupa los casos de POST /api/matches.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/matches', () => {
	/**
	 * EN: Rejects requests without Authorization header.
	 * ES: Rechaza las peticiones sin cabecera Authorization.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		wireMe();

		const res = await client.post('/api/matches').send({ mode: 'race' });

		expect(res.status).toBe(401);
	});

	/**
	 * EN: Rejects unknown modes and invalid bodies with 400.
	 * ES: Rechaza modos desconocidos y cuerpos inválidos con 400.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 con modo desconocido o cuerpo ilegible', async () => {
		wireMe();

		const badMode = await client
			.post('/api/matches')
			.set(AUTH)
			.send({ mode: 'orbit', timeMs: 1000 });
		expect(badMode.status).toBe(400);

		const missingTime = await client
			.post('/api/matches')
			.set(AUTH)
			.send({ mode: 'race' });
		expect(missingTime.status).toBe(400);

		const negative = await client
			.post('/api/matches')
			.set(AUTH)
			.send({ mode: 'race', score: -5, timeMs: 1000 });
		expect(negative.status).toBe(400);
	});

	/**
	 * EN: Records a landing match and checks the tiers unlocked in that call.
	 * ES: Registra una partida de aterrizaje y comprueba los niveles desbloqueados en esa llamada.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('201 con los niveles desbloqueados en esa partida', async () => {
		wireMe();

		const res = await client.post('/api/matches').set(AUTH).send({
			mode: 'landing',
			score: 41200,
			maxSpeed: 1840,
			avgSpeed: 468,
			distance: 12400,
			terrainTons: 3500,
			playerHits: 14,
			hitAllPlayers: true,
			timeMs: 84200,
		});

		expect(res.status).toBe(201);
		const body = data<RecordMatchResponse>(res);
		expect(body.match.id).toMatch(/^[0-9a-f-]{36}$/);
		expect(body.match.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
		expect(body.unlocked).toEqual([
			{ code: 'ACH-001', tier: 2 },
			{ code: 'ACH-002', tier: 1 },
			{ code: 'ACH-004', tier: 1 },
			{ code: 'ACH-005', tier: 1 },
			{ code: 'ACH-006', tier: 1 },
			{ code: 'ACH-008', tier: 2 },
		]);
		expect(await progressOf('ACH-007')).toBe(14);
		expect(await progressOf('ACH-009')).toBe(41200);
		expect(await progressOf('ACH-003')).toBe(0);
	});

	/**
	 * EN: Accumulates globals, keeps maximums and filters by mode.
	 * ES: Acumula globales, guarda máximos y filtra por modo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('acumula globales, guarda el máximo y filtra por modo', async () => {
		wireMe();
		await client.post('/api/matches').set(AUTH).send({
			mode: 'landing',
			score: 41200,
			maxSpeed: 1840,
			avgSpeed: 468,
			distance: 12400,
			terrainTons: 3500,
			playerHits: 14,
			hitAllPlayers: true,
			timeMs: 84200,
		});

		const res = await client.post('/api/matches').set(AUTH).send({
			mode: 'race',
			score: 8000,
			maxSpeed: 1500,
			asteroidsDestroyed: 40,
			distance: 5000,
			playerHits: 90,
			timeMs: 60000,
		});

		expect(res.status).toBe(201);
		expect(data<RecordMatchResponse>(res).unlocked).toEqual([
			{ code: 'ACH-003', tier: 2 },
			{ code: 'ACH-007', tier: 1 },
		]);
		expect(await progressOf('ACH-001')).toBe(1840);
		expect(await progressOf('ACH-004')).toBe(17400);
		expect(await progressOf('ACH-007')).toBe(104);
		expect(await progressOf('ACH-008')).toBe(41200);
		expect(await progressOf('ACH-009')).toBe(49200);
		expect(await progressOf('ACH-002')).toBe(468);
	});

	/**
	 * EN: Raises the level by totalScore thresholds and never lowers it.
	 * ES: Sube el nivel por umbrales de totalScore y nunca lo baja.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('sube el nivel por umbrales de totalScore y nunca lo baja', async () => {
		wireMe();
		await client.post('/api/matches').set(AUTH).send({
			mode: 'race',
			score: 120000,
			timeMs: 60000,
		});

		const raised = await client.get('/api/auth/me').set(AUTH);
		expect(raised.status).toBe(200);
		expect(data<{ level: number }>(raised).level).toBe(2);

		await client.post('/api/matches').set(AUTH).send({
			mode: 'race',
			score: 100,
			timeMs: 1000,
		});

		const kept = await client.get('/api/auth/me').set(AUTH);
		expect(data<{ level: number }>(kept).level).toBe(2);
	});

	/**
	 * EN: Stores the client fuel value and 0 when missing.
	 * ES: Guarda el fuel enviado por el cliente y 0 cuando falta.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('guarda el fuel que manda el cliente y 0 cuando falta', async () => {
		wireMe();

		await client
			.post('/api/matches')
			.set(AUTH)
			.send({ mode: 'race', fuel: 12.5, timeMs: 1000 });
		await client
			.post('/api/matches')
			.set(AUTH)
			.send({ mode: 'race', timeMs: 1000 });

		const rows = await testDb.sql`select fuel from matches order by fuel desc`;
		expect(rows.map((row) => Number(row.fuel))).toEqual([12.5, 0]);
	});

	/**
	 * EN: Returns empty unlocks when nothing new is unlocked.
	 * ES: Devuelve desbloqueos vacíos cuando no hay nada nuevo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('201 con unlocked vacío cuando no hay nada nuevo', async () => {
		wireMe();
		await client.post('/api/matches').set(AUTH).send({
			mode: 'landing',
			score: 41200,
			maxSpeed: 1840,
			timeMs: 84200,
		});

		const res = await client.post('/api/matches').set(AUTH).send({
			mode: 'landing',
			score: 41200,
			maxSpeed: 1840,
			timeMs: 84200,
		});

		expect(res.status).toBe(201);
		expect(data<RecordMatchResponse>(res).unlocked).toEqual([]);
	});
});
