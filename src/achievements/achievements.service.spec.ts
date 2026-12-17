import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';
import { recordRaceProgress } from './achievements.service';

const ME = '11111111-1111-4111-8111-111111111111';

let testDb: TestDatabase;

/**
 * EN: Creates the test database and the pilot auth user once.
 * ES: Crea la base de datos de prueba y el usuario piloto una vez.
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
});

/**
 * EN: Clears race progress before each test.
 * ES: Limpia el progreso de carrera antes de cada test.
 * @returns EN: Nothing. / ES: Nada.
 */
beforeEach(async () => {
	await testDb.sql`
		delete from achievement_progress
		where user_id = ${ME} and code in ('ACH-010', 'ACH-011', 'ACH-012', 'ACH-013')
	`;
});

/**
 * EN: The first finished race unlocks ACH-010 and only once.
 * ES: La primera carrera terminada desbloquea ACH-010 y solo una vez.
 * @returns EN: Nothing. / ES: Nada.
 */
it('primera carrera desbloquea ACH-010 una sola vez', async () => {
	const first = await recordRaceProgress(ME, { racePlayed: 1 });
	expect(first).toEqual([
		{ code: 'ACH-010', tier: 1, title: 'Primer cara a cara' },
	]);

	const second = await recordRaceProgress(ME, { racePlayed: 1 });
	expect(second).toEqual([]);
});

/**
 * EN: Wins accumulate until the next tier unlocks.
 * ES: Las victorias se acumulan hasta desbloquear el siguiente nivel.
 * @returns EN: Nothing. / ES: Nada.
 */
it('las victorias acumulan hasta el segundo nivel de ACH-011', async () => {
	expect(await recordRaceProgress(ME, { raceWins: 1 })).toEqual([
		{ code: 'ACH-011', tier: 1, title: 'Cabeza a cabeza' },
	]);
	for (let i = 0; i < 3; i += 1) {
		expect(await recordRaceProgress(ME, { raceWins: 1 })).toEqual([]);
	}
	expect(await recordRaceProgress(ME, { raceWins: 1 })).toEqual([
		{ code: 'ACH-011', tier: 2, title: 'Cabeza a cabeza' },
	]);
});

/**
 * EN: Clean landings and draws unlock their own achievements.
 * ES: Los aterrizajes limpios y los empates desbloquean los suyos.
 * @returns EN: Nothing. / ES: Nada.
 */
it('aterrizajes limpios y empates desbloquean ACH-012 y ACH-013', async () => {
	expect(
		await recordRaceProgress(ME, { raceCleanLandings: 1, raceDraws: 1 }),
	).toEqual(
		expect.arrayContaining([
			{ code: 'ACH-012', tier: 1, title: 'Aterrizaje de seda' },
			{ code: 'ACH-013', tier: 1, title: 'Ni contigo ni sin ti' },
		]),
	);
});

/**
 * EN: Rival contacts unlock ACH-006 and accumulate toward ACH-007.
 * ES: Los contactos con el rival desbloquean ACH-006 y suman a ACH-007.
 * @returns EN: Nothing. / ES: Nada.
 */
it('los contactos (raceHits) desbloquean ACH-006 y suman a ACH-007', async () => {
	expect(await recordRaceProgress(ME, { raceHits: 1 })).toEqual([
		{ code: 'ACH-006', tier: 1, title: 'Tocaorbitales' },
	]);
	expect(await recordRaceProgress(ME, { raceHits: 4 })).toEqual([
		{ code: 'ACH-007', tier: 1, title: 'Machaca orbitales' },
	]);
});

/**
 * EN: Unknown or zero deltas unlock nothing.
 * ES: Los incrementos desconocidos o a cero no desbloquean nada.
 * @returns EN: Nothing. / ES: Nada.
 */
it('incrementos a cero no desbloquean nada', async () => {
	expect(await recordRaceProgress(ME, { raceWins: 0 })).toEqual([]);
	expect(await recordRaceProgress(ME, {})).toEqual([]);
});
