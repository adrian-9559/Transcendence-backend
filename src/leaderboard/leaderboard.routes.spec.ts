import { createApp } from '../app';
import { api, data } from '../testing/api.client';
import { getSupabaseClient } from '../supabase/supabase.client';
import { supabaseUserFixture } from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';
import type { LeaderboardResponse, RecordMatchResponse } from '../models';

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
const BRAVO = '22222222-2222-4222-8222-222222222222';
const CHARLIE = '33333333-3333-4333-8333-333333333333';
const DELTA = '44444444-4444-4444-8444-444444444444';
const ECHO = '55555555-5555-4555-8555-555555555555';
const FRIEND = '66666666-6666-4666-8666-666666666666';

const getUser = jest.fn();
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

/** Identidad válida: el portador del token es siempre `ME`. */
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
	for (const id of [ME, BRAVO, CHARLIE, DELTA, ECHO, FRIEND]) {
		await createAuthUser(testDb.sql, id);
	}
	useTestDatabase(testDb);
});

afterAll(async () => {
	await closeTestDatabase();
	await testDb.close();
});

beforeEach(async () => {
	getUser.mockReset();
	wireMe();
	await testDb.sql`delete from matches`;
	await testDb.sql`delete from friendships`;
	await testDb.sql`delete from profiles`;
});

/** Partida sembrada a mano (más rápido y más fino que la API). */
async function seedMatch(
	userId: string,
	stats: {
		mode?: string;
		score?: number;
		maxSpeed?: number;
		fuel?: number;
	} = {},
	createdAt: Date = new Date(),
): Promise<void> {
	await testDb.sql`
		insert into matches (user_id, mode, score, max_speed, fuel, created_at)
		values (
			${userId},
			${stats.mode ?? 'race'},
			${stats.score ?? 0},
			${stats.maxSpeed ?? 0},
			${stats.fuel ?? 0},
			${createdAt.toISOString()}
		)
	`;
}

async function seedProfile(
	userId: string,
	name: string | null,
	level = 1,
): Promise<void> {
	await testDb.sql`
		insert into profiles (user_id, name, level)
		values (${userId}, ${name}, ${level})
		on conflict (user_id) do update set name = excluded.name, level = excluded.level
	`;
}

async function seedFriendship(
	requesterId: string,
	addresseeId: string,
	status = 'accepted',
): Promise<void> {
	await testDb.sql`
		insert into friendships (requester_id, addressee_id, status)
		values (${requesterId}, ${addresseeId}, ${status})
	`;
}

/** Pide el ranking y devuelve la respuesta ya tipada. */
async function leaderboard(query = ''): Promise<LeaderboardResponse> {
	const res = await client.get(`/api/leaderboard${query}`).set(AUTH);
	expect(res.status).toBe(200);
	return data<LeaderboardResponse>(res);
}

/** Pide y devuelve el status sin lanzar (para los 400). */
async function status(query: string): Promise<number> {
	const res = await client.get(`/api/leaderboard${query}`).set(AUTH);
	return res.status;
}

describe('GET /api/leaderboard', () => {
	it('401 sin cabecera Authorization', async () => {
		const res = await client.get('/api/leaderboard');
		expect(res.status).toBe(401);
	});

	it('400 con métrica, límite o rango inválidos', async () => {
		expect(await status('?metric=banana')).toBe(400);
		expect(await status('?limit=0')).toBe(400);
		expect(await status('?limit=101')).toBe(400);
		expect(await status('?offset=-1')).toBe(400);
		// `period` y `from`/`to` son excluyentes.
		expect(await status('?period=day&from=2026-01-01')).toBe(400);
		// Rango invertido.
		expect(await status('?from=2026-01-02&to=2026-01-01')).toBe(400);
		// Fecha ilegible.
		expect(await status('?from=ayer')).toBe(400);
	});

	it('ordena por puntuación acumulada y reparte los empates', async () => {
		await seedProfile(ME, 'Ada', 3);
		await seedProfile(BRAVO, 'Bravo', 5);
		await seedProfile(CHARLIE, 'Charlie', 2);

		await seedMatch(BRAVO, { score: 100 });
		await seedMatch(BRAVO, { score: 50 });
		await seedMatch(CHARLIE, { score: 150 });
		await seedMatch(ME, { score: 100 });

		const board = await leaderboard();

		expect(board.entries.map((e) => e.rank)).toEqual([1, 1, 3]);
		expect(board.entries.map((e) => e.value)).toEqual([150, 150, 100]);
		expect(board.entries.map((e) => e.pilot.name)).toEqual([
			'Bravo',
			'Charlie',
			'Ada',
		]);
		expect(board.entries[0].pilot.level).toBe(5);
		expect(board.entries[0].matchesPlayed).toBe(2);
		expect(board.total).toBe(3);
		expect(board.me).toEqual({ rank: 3, value: 100, matchesPlayed: 1 });
		expect(board.filters).toEqual({
			metric: 'score',
			mode: 'all',
			period: 'all',
			from: null,
			to: null,
			scope: 'all',
		});
		expect(board.limit).toBe(50);
		expect(board.offset).toBe(0);
	});

	it('metric=bestScore usa la mejor partida en vez de la suma', async () => {
		await seedProfile(BRAVO, 'Bravo');
		await seedProfile(CHARLIE, 'Charlie');

		await seedMatch(BRAVO, { score: 100 });
		await seedMatch(BRAVO, { score: 50 });
		await seedMatch(CHARLIE, { score: 90 });

		const board = await leaderboard('?metric=bestScore');

		expect(board.entries.map((e) => e.pilot.name)).toEqual([
			'Bravo',
			'Charlie',
		]);
		expect(board.entries.map((e) => e.value)).toEqual([100, 90]);
		expect(board.entries[0].matchesPlayed).toBe(2);
	});

	it('metric=maxSpeed guarda el máximo y no la suma', async () => {
		await seedProfile(BRAVO, 'Bravo');
		await seedMatch(BRAVO, { maxSpeed: 900 });
		await seedMatch(BRAVO, { maxSpeed: 1200 });

		const board = await leaderboard('?metric=maxSpeed');

		expect(board.entries[0].value).toBe(1200);
	});

	it('mode separa aterrizaje de carrera', async () => {
		await seedProfile(BRAVO, 'Bravo');
		await seedProfile(CHARLIE, 'Charlie');

		await seedMatch(BRAVO, { mode: 'landing', score: 100 });
		await seedMatch(BRAVO, { mode: 'race', score: 900 });
		await seedMatch(CHARLIE, { mode: 'race', score: 500 });

		const race = await leaderboard('?mode=race');
		expect(race.entries.map((e) => e.pilot.name)).toEqual(['Bravo', 'Charlie']);
		expect(race.entries.map((e) => e.value)).toEqual([900, 500]);
		// ME no tiene carreras: no entra en el ranking ni en `me`.
		expect(race.total).toBe(2);
		expect(race.me).toBeNull();

		const landing = await leaderboard('?mode=landing');
		expect(landing.entries.map((e) => e.value)).toEqual([100]);
		expect(landing.total).toBe(1);
	});

	it('period recorta por fecha y from/to aceptan rangos explícitos', async () => {
		await seedProfile(BRAVO, 'Bravo');
		await seedProfile(CHARLIE, 'Charlie');

		const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
		await seedMatch(BRAVO, { score: 100 }, threeDaysAgo);
		await seedMatch(CHARLIE, { score: 50 });

		const day = await leaderboard('?period=day');
		expect(day.entries.map((e) => e.pilot.name)).toEqual(['Charlie']);
		expect(day.total).toBe(1);
		// El eco de filtros refleja lo pedido: `period` sin rango explícito.
		expect(day.filters.period).toBe('day');
		expect(day.filters.from).toBeNull();

		const week = await leaderboard('?period=week');
		expect(week.entries.map((e) => e.value)).toEqual([100, 50]);

		// Rango explícito: `to` es exclusivo, `from` inclusivo.
		const explicit = await leaderboard('?from=2026-01-15&to=2026-01-25');
		expect(explicit.entries).toEqual([]);
		expect(explicit.total).toBe(0);
		expect(explicit.filters.from).toBe('2026-01-15T00:00:00.000Z');
		expect(explicit.filters.to).toBe('2026-01-25T00:00:00.000Z');
	});

	it('scope=friends comparte solo con los amigos aceptados', async () => {
		await seedProfile(ME, 'Ada');
		await seedProfile(BRAVO, 'Bravo');
		await seedProfile(FRIEND, 'Federica');

		await seedMatch(ME, { score: 100 });
		await seedMatch(BRAVO, { score: 999 });
		await seedMatch(FRIEND, { score: 300 });
		// Una solicitud pendiente no cuenta como amistad.
		await seedFriendship(ME, BRAVO, 'pending');
		await seedFriendship(ME, FRIEND, 'accepted');

		const board = await leaderboard('?scope=friends');

		expect(board.entries.map((e) => e.pilot.name)).toEqual(['Federica', 'Ada']);
		expect(board.entries.map((e) => e.value)).toEqual([300, 100]);
		expect(board.total).toBe(2);
		expect(board.me).toEqual({ rank: 2, value: 100, matchesPlayed: 1 });

		const all = await leaderboard();
		expect(all.total).toBe(3);
	});

	it('limit y offset devuelven la página con el total completo', async () => {
		await seedProfile(ME, 'Ada');
		await seedMatch(ME, { score: 100 });
		await seedMatch(BRAVO, { score: 200 });
		await seedMatch(CHARLIE, { score: 300 });
		await seedMatch(DELTA, { score: 400 });
		await seedMatch(ECHO, { score: 500 });

		const page = await leaderboard('?limit=2&offset=2');

		expect(page.entries.map((e) => e.rank)).toEqual([3, 4]);
		expect(page.entries.map((e) => e.value)).toEqual([300, 200]);
		expect(page.total).toBe(5);
		expect(page.limit).toBe(2);
		expect(page.offset).toBe(2);
		// `me` sigue informando aunque la página no incluya al piloto.
		expect(page.me).toEqual({ rank: 5, value: 100, matchesPlayed: 1 });
		expect(page.entries.some((e) => e.pilot.id === ME)).toBe(false);
	});

	it('responde vacío pero con total y me cuando el offset se pasa', async () => {
		await seedMatch(BRAVO, { score: 200 });
		await seedMatch(ME, { score: 100 });

		const board = await leaderboard('?limit=2&offset=50');

		expect(board.entries).toEqual([]);
		expect(board.total).toBe(2);
		expect(board.me).toEqual({ rank: 2, value: 100, matchesPlayed: 1 });
	});

	it('me es null cuando el piloto no tiene partidas', async () => {
		await seedMatch(BRAVO, { score: 200 });

		const board = await leaderboard();

		expect(board.total).toBe(1);
		expect(board.me).toBeNull();
	});

	it('piloto sin fila en profiles sale con nombre null y nivel 1', async () => {
		await seedMatch(DELTA, { score: 700 });

		const board = await leaderboard();

		expect(board.entries[0].pilot).toEqual({
			id: DELTA,
			name: null,
			level: 1,
			avatar: null,
			avatarUrl: null,
		});
	});

	it('lee el fuel que registró POST /api/matches', async () => {
		await seedProfile(ME, 'Ada');
		await seedProfile(BRAVO, 'Bravo');
		await seedMatch(BRAVO, { fuel: 30 });

		const posted = await client
			.post('/api/matches')
			.set(AUTH)
			.send({ mode: 'landing', fuel: 42.5, timeMs: 1000 });
		expect(posted.status).toBe(201);
		expect(data<RecordMatchResponse>(posted).match.id).toMatch(
			/^[0-9a-f-]{36}$/,
		);

		const board = await leaderboard('?metric=fuel');

		expect(board.entries.map((e) => e.pilot.name)).toEqual(['Ada', 'Bravo']);
		expect(board.entries.map((e) => e.value)).toEqual([42.5, 30]);
	});
});
