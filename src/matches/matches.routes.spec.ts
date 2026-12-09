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
	await testDb.sql`delete from achievement_progress`;
	await testDb.sql`delete from matches`;
});

async function progressOf(code: string): Promise<number> {
	const res = await client.get('/api/achievements').set(AUTH);
	const body = data<AchievementsListResponse>(res);
	return body.achievements.find((a) => a.code === code)?.value ?? -1;
}

describe('POST /api/matches', () => {
	it('401 sin cabecera Authorization', async () => {
		wireMe();

		const res = await client.post('/api/matches').send({ mode: 'race' });

		expect(res.status).toBe(401);
	});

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
		// Globales que no llegan a tier quedan guardados igual.
		expect(await progressOf('ACH-007')).toBe(14);
		expect(await progressOf('ACH-009')).toBe(41200);
		// El modo aterrizaje no mueve el contador de carrera.
		expect(await progressOf('ACH-003')).toBe(0);
	});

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
		// maxSpeed no baja; distance y playerHits suman; score guarda el max.
		expect(await progressOf('ACH-001')).toBe(1840);
		expect(await progressOf('ACH-004')).toBe(17400);
		expect(await progressOf('ACH-007')).toBe(104);
		expect(await progressOf('ACH-008')).toBe(41200);
		expect(await progressOf('ACH-009')).toBe(49200);
		// La carrera no toca la media de aterrizaje ni viceversa.
		expect(await progressOf('ACH-002')).toBe(468);
	});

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
