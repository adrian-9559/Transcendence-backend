import { createApp } from '../app';
import { api, data } from '../testing/api.client';
import { getSupabaseClient } from '../supabase/supabase.client';
import { supabaseUserFixture } from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';
import type {
	AchievementsListResponse,
	MatchHistoryResponse,
	RecordMatchResponse,
	SetMatchOutcomeResponse,
} from '../models';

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
const OTHER = '22222222-2222-4222-8222-222222222222';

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
	await createAuthUser(testDb.sql, OTHER);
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

/**
 * EN: Records a match for ME through the API and returns its id.
 * ES: Registra una partida de ME por la API y devuelve su id.
 * @param body EN: Match body. / ES: Cuerpo de la partida.
 * @returns EN: Recorded match id. / ES: Id de la partida registrada.
 */
async function record(body: Record<string, unknown>): Promise<string> {
	const res = await client.post('/api/matches').set(AUTH).send(body);
	expect(res.status).toBe(201);
	return data<RecordMatchResponse>(res).match.id;
}

/**
 * EN: Groups the GET /api/matches (history) cases.
 * ES: Agrupa los casos de GET /api/matches (historial).
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /api/matches', () => {
	/**
	 * EN: Rejects requests without Authorization header.
	 * ES: Rechaza las peticiones sin cabecera Authorization.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		wireMe();
		const res = await client.get('/api/matches');
		expect(res.status).toBe(401);
	});

	/**
	 * EN: Empty history has total 0 and no best score.
	 * ES: Un historial vacío tiene total 0 y sin mejor puntuación.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('vacío: total 0 y best null', async () => {
		wireMe();
		const res = await client.get('/api/matches').set(AUTH);
		expect(res.status).toBe(200);
		expect(data<MatchHistoryResponse>(res)).toEqual({
			entries: [],
			total: 0,
			landed: 0,
			best: null,
			limit: 10,
			offset: 0,
		});
	});

	/**
	 * EN: Lists only own matches, newest first, with total, best and pages.
	 * ES: Lista solo las partidas propias, de la más nueva a la más vieja, con total, mejor y páginas.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('solo las propias, de la más nueva a la más vieja, con total, best y páginas', async () => {
		wireMe();
		await testDb.sql`
			insert into matches (user_id, mode, score, time_ms, created_at)
			values
				(${ME}, 'landing', 120, 5000, now() - interval '3 minutes'),
				(${ME}, 'landing', 0, 2600, now() - interval '2 minutes'),
				(${ME}, 'landing', 75, 4100, now() - interval '1 minute'),
				(${OTHER}, 'landing', 9999, 3000, now())
		`;

		const res = await client.get('/api/matches?limit=2').set(AUTH);
		expect(res.status).toBe(200);
		const page = data<MatchHistoryResponse>(res);
		expect(page.total).toBe(3);
		expect(page.best).toBe(120);
		expect(page.entries.map((e) => [e.score, e.timeMs, e.outcome])).toEqual([
			[75, 4100, null],
			[0, 2600, null],
		]);
		expect(page.entries[0].mode).toBe('landing');
		expect(page.entries[0].recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

		const next = data<MatchHistoryResponse>(
			await client.get('/api/matches?limit=2&offset=2').set(AUTH),
		);
		expect(next.entries.map((e) => e.score)).toEqual([120]);
	});

	/**
	 * EN: Rejects an out-of-range limit with 400.
	 * ES: Rechaza un limit fuera de rango con 400.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 con limit fuera de rango', async () => {
		wireMe();
		const res = await client.get('/api/matches?limit=500').set(AUTH);
		expect(res.status).toBe(400);
	});

	/**
	 * EN: A POST with outcome stores it and the history shows it.
	 * ES: Un POST con resultado lo guarda y el historial lo enseña.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el outcome del POST se guarda y sale en el historial', async () => {
		wireMe();
		await record({ mode: 'landing', score: 0, timeMs: 2600, outcome: 'crash' });

		const page = data<MatchHistoryResponse>(
			await client.get('/api/matches').set(AUTH),
		);
		expect(page.entries[0].outcome).toBe('crash');
	});

	/**
	 * EN: Counts only clean landings in `landed`.
	 * ES: Cuenta solo los aterrizajes limpios en `landed`.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('landed cuenta solo los aterrizajes limpios', async () => {
		wireMe();
		await record({
			mode: 'landing',
			score: 140,
			timeMs: 5000,
			outcome: 'landed',
		});
		await record({ mode: 'landing', score: 60, timeMs: 5000, outcome: 'hard' });
		await record({ mode: 'landing', score: 0, timeMs: 2600, outcome: 'crash' });
		await record({ mode: 'landing', score: 90, timeMs: 4000 });

		const page = data<MatchHistoryResponse>(
			await client.get('/api/matches').set(AUTH),
		);
		expect(page.total).toBe(4);
		expect(page.landed).toBe(1);
	});
});

/**
 * EN: Groups the PATCH /api/matches/:id/outcome cases.
 * ES: Agrupa los casos de PATCH /api/matches/:id/outcome.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('PATCH /api/matches/:id/outcome', () => {
	/**
	 * EN: Sets the outcome once; repeating the same one is fine.
	 * ES: Apunta el resultado una vez; repetir el mismo no es error.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('lo apunta y repetir el mismo no es error', async () => {
		wireMe();
		const id = await record({ mode: 'landing', score: 140, timeMs: 5000 });

		const res = await client
			.patch(`/api/matches/${id}/outcome`)
			.set(AUTH)
			.send({ outcome: 'landed' });
		expect(res.status).toBe(200);
		expect(data<SetMatchOutcomeResponse>(res)).toEqual({
			match: { id, outcome: 'landed' },
		});

		const again = await client
			.patch(`/api/matches/${id}/outcome`)
			.set(AUTH)
			.send({ outcome: 'landed' });
		expect(again.status).toBe(200);

		const page = data<MatchHistoryResponse>(
			await client.get('/api/matches').set(AUTH),
		);
		expect(page.entries[0].outcome).toBe('landed');
	});

	/**
	 * EN: A different outcome after one is set is a 409.
	 * ES: Otro resultado cuando ya hay uno es un 409.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('409 si ya tenía otro resultado', async () => {
		wireMe();
		const id = await record({
			mode: 'landing',
			score: 0,
			timeMs: 2600,
			outcome: 'crash',
		});

		const res = await client
			.patch(`/api/matches/${id}/outcome`)
			.set(AUTH)
			.send({ outcome: 'landed' });
		expect(res.status).toBe(409);
	});

	/**
	 * EN: Another pilot match or a missing one is a 404 and is not touched.
	 * ES: La partida de otro piloto o una que no existe da 404 y no se toca.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('404 con la partida de otro piloto o una que no existe', async () => {
		wireMe();
		const rows = await testDb.sql`
			insert into matches (user_id, mode, score, time_ms)
			values (${OTHER}, 'landing', 50, 3000)
			returning id
		`;
		const otherId = String(rows[0].id);

		const res = await client
			.patch(`/api/matches/${otherId}/outcome`)
			.set(AUTH)
			.send({ outcome: 'landed' });
		expect(res.status).toBe(404);
		const after =
			await testDb.sql`select outcome from matches where id = ${otherId}`;
		expect(after[0].outcome).toBeNull();

		const missing = await client
			.patch('/api/matches/33333333-3333-4333-8333-333333333333/outcome')
			.set(AUTH)
			.send({ outcome: 'landed' });
		expect(missing.status).toBe(404);
	});

	/**
	 * EN: Bad id, bad outcome or no token are rejected.
	 * ES: Id malo, resultado malo o sin token se rechazan.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 con id o resultado malos y 401 sin token', async () => {
		wireMe();
		const id = await record({ mode: 'landing', score: 10, timeMs: 3000 });

		const badId = await client
			.patch('/api/matches/not-a-uuid/outcome')
			.set(AUTH)
			.send({ outcome: 'landed' });
		expect(badId.status).toBe(400);

		const badOutcome = await client
			.patch(`/api/matches/${id}/outcome`)
			.set(AUTH)
			.send({ outcome: 'exploded' });
		expect(badOutcome.status).toBe(400);

		const noToken = await client
			.patch(`/api/matches/${id}/outcome`)
			.send({ outcome: 'landed' });
		expect(noToken.status).toBe(401);
	});
});
