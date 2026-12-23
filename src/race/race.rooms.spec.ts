import {
	createRaceStore,
	RACE_INACTIVITY_MS,
	RACE_RELAY_INTERVAL_MS,
	RACE_TIMEOUT_MS,
	type RaceEnd,
	type RaceStore,
	type RaceStoreResult,
} from './race.rooms';

const HOST = 'pilot-host';
const RIVAL = 'pilot-rival';
const GUEST = 'pilot-guest';

/** Reloj controlable para los tests del almacén. */
interface Harness {
	store: RaceStore;
	clock: { t: number };
}

/**
 * EN: Builds a store with a controllable clock and deterministic RNG.
 * ES: Construye un almacén con reloj controlable y RNG determinista.
 * @param random EN: Optional scripted RNG. / ES: RNG opcional guionizado.
 * @returns EN: Store plus clock handle. / ES: Almacén con manija de reloj.
 */
function harness(random?: () => number): Harness {
	const clock = { t: 1_000_000 };
	let draws = 0;
	const rand = random ?? (() => (draws++ % 100) / 100);
	return {
		store: createRaceStore({ now: () => clock.t, random: rand }),
		clock,
	};
}

/**
 * EN: Unwraps a successful store result, failing the test otherwise.
 * ES: Desenvuelve un resultado exitoso; falla el test en caso contrario.
 * @param result EN: Store result under inspection. / ES: Resultado del almacén a inspeccionar.
 * @returns EN: Success payload. / ES: Contenido del éxito.
 */
function ok<T>(result: RaceStoreResult<T>): T {
	if (!result.ok) throw new Error(`Resultado inesperado: ${result.code}`);
	return result.value;
}

/**
 * EN: Starts a race between HOST (host) and RIVAL with a fresh store.
 * ES: Arranca una carrera entre HOST (anfitrión) y RIVAL con almacén nuevo.
 * @returns EN: Harness with the racing room code and seed. / ES: Harness con código y semilla de la sala.
 */
function startedRace(): Harness & { code: string; seed: number } {
	const h = harness();
	const { code } = ok(h.store.create(HOST));
	const start = ok(h.store.join(RIVAL, code));
	// Ambos pilotos listos: el GO fija el inicio del reloj de carrera.
	ok(h.store.ready(HOST));
	ok(h.store.ready(RIVAL));
	return { ...h, code, seed: start.seed };
}

/**
 * EN: Groups the room creation tests.
 * ES: Agrupa las pruebas de creación de salas.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('create', () => {
	/**
	 * EN: Creates a lobby room with a 6-char code and an integer seed.
	 * ES: Crea una sala en lobby con código de6 y semilla entera.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('crea una sala en lobby con código de6 y semilla entera', () => {
		const h = harness();

		const { code } = ok(h.store.create(HOST));

		expect(code).toMatch(/^[A-Z0-9]{6}$/);
		expect(h.store.roomOf(HOST)).toEqual({
			code,
			seed: expect.any(Number),
			status: 'lobby',
			players: [HOST],
		});
		expect(Number.isInteger(h.store.roomOf(HOST)?.seed)).toBe(true);
		// El barrido no toca salas en lobby.
		expect(h.store.sweep()).toEqual([]);
	});

	/**
	 * EN: A stale own empty lobby never blocks searching again:
	 * creating again closes it, queueing closes it, and only a
	 * racing seat still rejects.
	 * ES: Un lobby propio vacío nunca bloquea volver a buscar:
	 * crear otra vez lo cierra, encolar lo cierra, y solo una
	 * plaza en carrera sigue rechazando.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('un lobby propio vacío no bloquea al volver a buscar', () => {
		const h = harness();
		const first = ok(h.store.create(HOST));

		// Crear otra vez: el lobby anterior se cierra, no hay error.
		const second = ok(h.store.create(HOST));
		expect(second.code).toMatch(/^[A-Z0-9]{6}$/);
		expect(h.store.join(RIVAL, first.code)).toEqual({
			ok: false,
			code: 'room-not-found',
		});

		// Encolar desde el lobby propio: lo cierra y encola.
		expect(ok(h.store.queue(HOST))).toEqual({ kind: 'queued' });
		expect(h.store.join(RIVAL, second.code)).toEqual({
			ok: false,
			code: 'room-not-found',
		});

		// Solo-en-cola no es "ya en sala": crear lo des-encola.
		expect(ok(h.store.create(HOST)).code).toMatch(/^[A-Z0-9]{6}$/);
		expect(h.store.queuedUsers()).toEqual([]);
		// Y unirse a la sala de otro desde el lobby propio funciona.
		const rivalRoom = ok(h.store.create(RIVAL));
		const joined = ok(h.store.join(HOST, rivalRoom.code));
		expect(joined.players).toEqual([RIVAL, HOST]);

		// En carrera sí se rechaza volver a buscar.
		const race = startedRace();
		expect(race.store.queue(HOST)).toEqual({
			ok: false,
			code: 'already-in-room',
		});
		expect(race.store.create(HOST)).toEqual({
			ok: false,
			code: 'already-in-room',
		});
	});

	/**
	 * EN: Retries the code until a free one is found.
	 * ES: Reintenta el código hasta encontrar uno libre.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('reintenta el código hasta encontrar uno libre', () => {
		// Seis0 → 'AAAAAA' + semilla; otros seis0 → colisión; seis0.9 → libre.
		const values = [
			0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9,
		];
		let i = 0;
		const h = harness(() => values[i++ % values.length]);

		const first = ok(h.store.create(HOST));
		const second = ok(h.store.create(RIVAL));

		expect(first.code).toBe('AAAAAA');
		expect(second.code).toBe('666666');
		expect(second.code).not.toBe(first.code);
	});

	/**
	 * EN: Throws when no free code can be allocated.
	 * ES: Lanza cuando no se puede asignar un código libre.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('falla si no quedan códigos libres', () => {
		const h = harness(() => 0.5);
		ok(h.store.create(HOST));

		expect(() => h.store.create(RIVAL)).toThrow(
			'Could not allocate a free race room code',
		);
	});
});

/**
 * EN: Groups the join tests.
 * ES: Agrupa las pruebas de unión por código.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('join', () => {
	/**
	 * EN: Accepts a lowercase code and starts the race with the seed.
	 * ES: Acepta el código en minúsculas y arranca con la semilla.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('acepta minúsculas y arranca con la semilla compartida', () => {
		const h = harness();
		const { code } = ok(h.store.create(HOST));
		const roomBefore = h.store.roomOf(HOST);

		const start = ok(h.store.join(RIVAL, code.toLowerCase()));

		expect(start.players).toEqual([HOST, RIVAL]);
		expect(start.seed).toBe(roomBefore?.seed);
		expect(h.store.roomOf(RIVAL)).toEqual({
			code,
			seed: start.seed,
			status: 'racing',
			players: [HOST, RIVAL],
		});
	});

	/**
	 * EN: Rejects malformed codes with invalid-code.
	 * ES: Rechaza códigos malformados con invalid-code.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rechaza códigos malformados con invalid-code', () => {
		const h = harness();

		for (const bad of ['', 'AB', 'ABCDEFG', 'AB CD1', 'ABC12!']) {
			expect(h.store.join(RIVAL, bad)).toEqual({
				ok: false,
				code: 'invalid-code',
			});
		}
	});

	/**
	 * EN: Rejects unknown codes with room-not-found.
	 * ES: Rechaza códigos inexistentes con room-not-found.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rechaza un código inexistente con room-not-found', () => {
		const h = harness();

		expect(h.store.join(RIVAL, 'ZZ9Y87')).toEqual({
			ok: false,
			code: 'room-not-found',
		});
	});

	/**
	 * EN: Rejects joining a full or racing room with room-full.
	 * ES: Rechaza unirse a sala llena o en carrera con room-full.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rechaza sala llena o en carrera con room-full', () => {
		const h = harness();
		const { code } = ok(h.store.create(HOST));
		ok(h.store.join(RIVAL, code));

		expect(h.store.join(GUEST, code)).toEqual({
			ok: false,
			code: 'room-full',
		});
	});

	/**
	 * EN: Rejects joining your own room with already-in-room.
	 * ES: Rechaza unirse a tu propia sala con already-in-room.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rechaza unirse a la propia sala con already-in-room', () => {
		const h = harness();
		const { code } = ok(h.store.create(HOST));

		expect(h.store.join(HOST, code)).toEqual({
			ok: false,
			code: 'already-in-room',
		});
	});
});

/**
 * EN: Groups the random queue tests.
 * ES: Agrupa las pruebas de la cola aleatoria.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('queue', () => {
	/**
	 * EN: Pairs exactly two players and keeps the third waiting.
	 * ES: Empareja exactamente a dos y deja al tercero esperando.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('empareja exactamente a dos y deja al tercero esperando', () => {
		const h = harness();

		expect(ok(h.store.queue(HOST))).toEqual({ kind: 'queued' });
		// Encolar dos veces no duplica la plaza.
		expect(ok(h.store.queue(HOST))).toEqual({ kind: 'queued' });
		const matched = ok(h.store.queue(RIVAL));
		expect(matched).toEqual({
			kind: 'matched',
			start: {
				code: expect.stringMatching(/^[A-Z0-9]{6}$/),
				seed: expect.any(Number),
				players: [HOST, RIVAL],
			},
		});
		expect(h.store.queuedUsers()).toEqual([]);
		expect(h.store.roomOf(HOST)?.status).toBe('racing');

		expect(ok(h.store.queue(GUEST))).toEqual({ kind: 'queued' });
		expect(h.store.queuedUsers()).toEqual([GUEST]);
		const fourth = 'pilot-fourth';
		const secondMatch = ok(h.store.queue(fourth));
		expect(secondMatch).toEqual({
			kind: 'matched',
			start: expect.objectContaining({ players: [GUEST, fourth] }),
		});
		expect(h.store.queuedUsers()).toEqual([]);
	});

	/**
	 * EN: Creating a room while only queued dequeues instead of
	 * failing already-in-room (queue → exit → friends flow).
	 * ES: Crear una sala estando solo en cola sale de la cola en vez
	 * de fallar already-in-room (flujo cola → salir → amigos).
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('crear una sala encolado sale de la cola y crea', () => {
		const h = harness();
		ok(h.store.queue(HOST));

		const created = ok(h.store.create(HOST));
		expect(created.code).toMatch(/^[A-Z0-9]{6}$/);
		expect(h.store.queuedUsers()).toEqual([]);
		expect(h.store.roomOf(HOST)?.status).toBe('lobby');
	});

	/**
	 * EN: Joining a room while only queued dequeues and seats.
	 * ES: Unirse a una sala estando solo en cola lo sienta y lo des-encola.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('unirse encolado sale de la cola y se sienta', () => {
		const h = harness();
		const { code } = ok(h.store.create(RIVAL));
		ok(h.store.queue(HOST));

		const start = ok(h.store.join(HOST, code));
		expect(start.players).toEqual([RIVAL, HOST]);
		expect(h.store.queuedUsers()).toEqual([]);
		expect(h.store.roomOf(HOST)?.status).toBe('racing');
	});
});

describe('rematch', () => {
	/**
	 * EN: Rematch: first ask offers, the rival's ask starts a new
	 * race with the same pair; consumed afterwards.
	 * ES: Revancha: el primero ofrece, el rival la acepta y arranca
	 * otra carrera con la misma pareja; consumida después.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('la revancha necesita a los dos y crea la sala nueva', () => {
		const h = startedRace();
		ok(h.store.crash(HOST));
		ok(h.store.crash(RIVAL));

		expect(ok(h.store.rematch(HOST))).toEqual({
			kind: 'offered',
			opponent: RIVAL,
		});
		expect(h.store.roomOf(HOST)).toBeNull();

		const matched = ok(h.store.rematch(RIVAL));
		expect(matched.kind).toBe('matched');
		if (matched.kind === 'matched') {
			expect(matched.start.players).toEqual([HOST, RIVAL]);
			expect(matched.start.code).toMatch(/^[A-Z0-9]{6}$/);
		}
		expect(h.store.roomOf(HOST)?.status).toBe('racing');
		// Ya sentados: otra petición es already-in-room.
		expect(h.store.rematch(HOST)).toEqual({
			ok: false,
			code: 'already-in-room',
		});
	});

	/**
	 * EN: No rematch without a just-finished race, and offers expire.
	 * ES: Sin carrera recién terminada no hay revancha, y la oferta caduca.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('sin pareja terminada no hay revancha y la oferta caduca', () => {
		const h = startedRace();
		expect(h.store.rematch(GUEST)).toEqual({
			ok: false,
			code: 'not-in-room',
		});
		ok(h.store.crash(HOST));
		ok(h.store.crash(RIVAL));
		ok(h.store.rematch(HOST));

		h.clock.t += 31_000;
		h.store.sweep();
		expect(h.store.rematch(RIVAL)).toEqual({
			ok: false,
			code: 'not-in-room',
		});
	});
});

/**
 * EN: Groups the crash arbiter matrix tests.
 * ES: Agrupa la matriz de pruebas del árbitro de crashes.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('crash', () => {
	/**
	 * EN: A crash against a rival with landings loses (host crashes).
	 * ES: Un crash con rival que tiene aterrizajes pierde (crash del anfitrión).
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('crash con rival con aterrizajes: gana el rival (anfitrión)', () => {
		const h = startedRace();
		ok(h.store.landed(RIVAL));

		const ends = ok(h.store.crash(HOST));

		expect(ends).toEqual([
			{
				code: h.code,
				outcomes: [
					{
						userId: HOST,
						result: 'lose',
						reason: 'rival-crashed-you-landed',
						landings: 0,
					},
					{
						userId: RIVAL,
						result: 'win',
						reason: 'rival-crashed-you-landed',
						landings: 1,
					},
				],
			},
		]);
		expect(h.store.roomOf(HOST)).toBeNull();
	});

	/**
	 * EN: A crash against a rival with landings loses (rival crashes).
	 * ES: Un crash con rival que tiene aterrizajes pierde (crash del rival).
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('crash con rival con aterrizajes: gana el rival (rival)', () => {
		const h = startedRace();
		ok(h.store.landed(HOST));

		const ends = ok(h.store.crash(RIVAL));

		expect(ends[0].outcomes).toEqual([
			{
				userId: HOST,
				result: 'win',
				reason: 'rival-crashed-you-landed',
				landings: 1,
			},
			{
				userId: RIVAL,
				result: 'lose',
				reason: 'rival-crashed-you-landed',
				landings: 0,
			},
		]);
	});

	/**
	 * EN: A crash with the rival at zero keeps the race alive and the
	 * rival's first landing wins it.
	 * ES: Un crash con rival a cero mantiene la carrera y el primer
	 * aterrizaje del rival la gana.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('crash a cero deja viva la carrera y el aterrizaje rival gana', () => {
		const h = startedRace();

		expect(ok(h.store.crash(HOST))).toEqual([]);
		expect(h.store.roomOf(HOST)?.status).toBe('racing');

		const ends = ok(h.store.landed(RIVAL));
		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'lose', reason: 'landed-well', landings: 0 },
			{ userId: RIVAL, result: 'win', reason: 'landed-well', landings: 1 },
		]);
		expect(h.store.roomOf(RIVAL)).toBeNull();
	});

	/**
	 * EN: The mirror case: the rival crashed and our landing wins.
	 * ES: El caso espejo: el rival explotó y nuestro aterrizaje gana.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el primer aterrizaje tras el crash rival gana la carrera', () => {
		const h = startedRace();

		expect(ok(h.store.crash(RIVAL))).toEqual([]);

		const ends = ok(h.store.landed(HOST));
		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'win', reason: 'landed-well', landings: 1 },
			{ userId: RIVAL, result: 'lose', reason: 'landed-well', landings: 0 },
		]);
	});

	/**
	 * EN: Both crashing with zero landings ends in a draw.
	 * ES: Doble crash con cero aterrizajes termina en empate.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('doble crash con rival a cero es empate', () => {
		const h = startedRace();
		expect(ok(h.store.crash(HOST))).toEqual([]);

		const ends = ok(h.store.crash(RIVAL));

		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'draw', reason: 'both-crashed', landings: 0 },
			{ userId: RIVAL, result: 'draw', reason: 'both-crashed', landings: 0 },
		]);
		expect(h.store.roomOf(HOST)).toBeNull();
	});

	/**
	 * EN: A crashed player's landing is ignored by the arbiter.
	 * ES: El aterrizaje de un jugador ya explotado lo ignora el árbitro.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el aterrizaje de un jugador ya explotado no cuenta', () => {
		const h = startedRace();
		ok(h.store.crash(HOST));
		expect(ok(h.store.landed(HOST))).toEqual([]);

		// Sondeo: si el aterrizaje hubiera contado, HOST ganaría aquí.
		const ends = h.store.disconnect(RIVAL);
		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'draw', reason: 'disconnect', landings: 0 },
			{ userId: RIVAL, result: 'draw', reason: 'disconnect', landings: 0 },
		]);
	});
});

/**
 * EN: Groups the leave and inactivity tests.
 * ES: Agrupa las pruebas de salida e inactividad.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('disconnect', () => {
	/**
	 * EN: A leaver whose rival has landings loses the race to them.
	 * ES: Quien se va con rival que tiene aterrizajes pierde ante él.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('desconexión con rival con aterrizajes: gana el rival', () => {
		const h = startedRace();
		ok(h.store.landed(RIVAL));

		const ends = h.store.disconnect(HOST);

		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'lose', reason: 'disconnect', landings: 0 },
			{ userId: RIVAL, result: 'win', reason: 'disconnect', landings: 1 },
		]);
	});

	/**
	 * EN: A leaver whose rival has zero landings draws immediately.
	 * ES: Quien se va con rival a cero empata directo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('desconexión con rival a cero es empate directo', () => {
		const h = startedRace();

		const ends = h.store.disconnect(HOST);

		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'draw', reason: 'disconnect', landings: 0 },
			{ userId: RIVAL, result: 'draw', reason: 'disconnect', landings: 0 },
		]);
	});

	/**
	 * EN: Leaving the lobby closes the room for everyone.
	 * ES: Salir del lobby cierra la sala para todos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('desconexión en el lobby cierra la sala', () => {
		const h = harness();
		const { code } = ok(h.store.create(HOST));

		expect(h.store.disconnect(HOST)).toEqual([]);
		expect(h.store.roomOf(HOST)).toBeNull();
		expect(h.store.join(RIVAL, code)).toEqual({
			ok: false,
			code: 'room-not-found',
		});
	});

	/**
	 * EN: Leaving the queue frees the seat for the next match.
	 * ES: Salir de la cola libera la plaza para el siguiente empareje.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('desconexión en la cola la vacía', () => {
		const h = harness();
		ok(h.store.queue(HOST));
		expect(h.store.queuedUsers()).toEqual([HOST]);

		expect(h.store.disconnect(HOST)).toEqual([]);
		expect(h.store.queuedUsers()).toEqual([]);
		expect(ok(h.store.queue(RIVAL))).toEqual({ kind: 'queued' });
	});

	/**
	 * EN: Disconnecting an unknown user is a no-op.
	 * ES: Desconectar a un desconocido no hace nada.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('desconexión de un desconocido no hace nada', () => {
		const h = harness();

		expect(h.store.disconnect(GUEST)).toEqual([]);
		expect(h.store.touch(GUEST)).toBeUndefined();
	});
});

/**
 * EN: Runs a race to the 5-minute fallback with given landings.
 * ES: Lleva una carrera al fallback de5 min con los aterrizajes dados.
 * @param hostL EN: HOST landings. / ES: Aterrizajes de HOST.
 * @param rivalL EN: RIVAL landings. / ES: Aterrizajes de RIVAL.
 * @returns EN: The single end produced by the sweep. / ES: El único fin producido por el barrido.
 */
function timeoutEnd(hostL: number, rivalL: number): RaceEnd {
	const h = startedRace();
	for (let i = 0; i < hostL; i++) {
		ok(h.store.landed(HOST));
		h.clock.t += 3_000;
	}
	for (let i = 0; i < rivalL; i++) {
		ok(h.store.landed(RIVAL));
		h.clock.t += 3_000;
	}
	// A4:59 toco a ambos para que la inactividad no dispare antes.
	h.clock.t += RACE_TIMEOUT_MS - 1;
	h.store.touch(HOST);
	h.store.touch(RIVAL);
	h.clock.t += 2;
	const ends = h.store.sweep();
	expect(ends).toHaveLength(1);
	return ends[0];
}

/**
 * EN: Groups the sweep tests for inactivity and the fallback.
 * ES: Agrupa las pruebas de barrido de inactividad y fallback.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('sweep', () => {
	/**
	 * EN: Ends the race only past 10s of inactivity, not at 10s.
	 * ES: Termina la carrera solo pasados10 s de inactividad, no a10 s.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('la inactividad de10 s exactos no termina; por encima sí', () => {
		const h = startedRace();

		h.clock.t += RACE_INACTIVITY_MS;
		expect(h.store.sweep()).toEqual([]);

		h.clock.t += 1;
		const ends = h.store.sweep();
		expect(ends).toHaveLength(1);
		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'draw', reason: 'disconnect', landings: 0 },
			{ userId: RIVAL, result: 'draw', reason: 'disconnect', landings: 0 },
		]);
		expect(h.store.roomOf(HOST)).toBeNull();
	});

	/**
	 * EN: Touching a player refreshes their inactivity deadline.
	 * ES: Tocar a un jugador refresca su plazo de inactividad.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('touch refresca la inactividad del jugador', () => {
		const h = startedRace();
		ok(h.store.landed(HOST));

		h.clock.t += 9_000;
		h.store.touch(HOST);
		h.clock.t += 2_000;
		const ends = h.store.sweep();

		// Solo RIVAL lleva11 s quieto: se va y HOST, con aterrizaje, gana.
		expect(ends).toHaveLength(1);
		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'win', reason: 'disconnect', landings: 1 },
			{ userId: RIVAL, result: 'lose', reason: 'disconnect', landings: 0 },
		]);
	});

	/**
	 * EN: The fallback gives the win to the player with more landings.
	 * ES: El fallback da la victoria al de más aterrizajes.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el fallback de5 min gana al de más aterrizajes', () => {
		const hostWins = timeoutEnd(2, 1);
		expect(hostWins.outcomes).toEqual([
			{ userId: HOST, result: 'win', reason: 'timeout', landings: 2 },
			{ userId: RIVAL, result: 'lose', reason: 'timeout', landings: 1 },
		]);

		const rivalWins = timeoutEnd(1, 2);
		expect(rivalWins.outcomes).toEqual([
			{ userId: HOST, result: 'lose', reason: 'timeout', landings: 1 },
			{ userId: RIVAL, result: 'win', reason: 'timeout', landings: 2 },
		]);
	});

	/**
	 * EN: The fallback draws when both have the same landings.
	 * ES: El fallback empata con los mismos aterrizajes.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el fallback de5 min empata con aterrizajes iguales', () => {
		const draw = timeoutEnd(1, 1);
		expect(draw.outcomes).toEqual([
			{ userId: HOST, result: 'draw', reason: 'timeout', landings: 1 },
			{ userId: RIVAL, result: 'draw', reason: 'timeout', landings: 1 },
		]);
	});
});

/**
 * EN: Groups the progress relay throttle tests.
 * ES: Agrupa las pruebas de throttle del relay de progress.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('progress', () => {
	/**
	 * EN: Relays the first progress and filters the next 100ms.
	 * ES: Relaya el primer progress y filtra los siguientes100 ms.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('relaya el primer progress y filtra durante100 ms', () => {
		const h = startedRace();

		expect(ok(h.store.progress(HOST))).toEqual({
			relay: true,
			opponent: RIVAL,
			landings: 0,
			crashed: false,
		});
		expect(ok(h.store.progress(HOST)).relay).toBe(false);

		h.clock.t += RACE_RELAY_INTERVAL_MS - 1;
		expect(ok(h.store.progress(HOST)).relay).toBe(false);

		h.clock.t += 1;
		expect(ok(h.store.progress(HOST)).relay).toBe(true);
	});

	/**
	 * EN: The throttle window is per player, not per room.
	 * ES: La ventana de throttle es por jugador, no por sala.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el throttle es por jugador', () => {
		const h = startedRace();
		expect(ok(h.store.progress(HOST)).relay).toBe(true);

		expect(ok(h.store.progress(RIVAL))).toEqual({
			relay: true,
			opponent: HOST,
			landings: 0,
			crashed: false,
		});
	});

	/**
	 * EN: Progress outside a racing room answers not-in-room.
	 * ES: Progress fuera de una carrera en curso responde not-in-room.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('progress fuera de carrera responde not-in-room', () => {
		const h = harness();
		expect(h.store.progress(HOST)).toEqual({
			ok: false,
			code: 'not-in-room',
		});

		ok(h.store.create(HOST));
		expect(h.store.progress(HOST)).toEqual({
			ok: false,
			code: 'not-in-room',
		});
	});
});

/**
 * EN: Groups the room lifecycle tests after an end.
 * ES: Agrupa las pruebas de ciclo de vida tras un fin.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('ciclo de vida', () => {
	/**
	 * EN: Closes the room on end and frees the player to replay.
	 * ES: Cierra la sala al terminar y libera al jugador para repetir.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('tras ended la sala se cierra y se puede volver a crear', () => {
		const h = startedRace();
		expect(ok(h.store.crash(HOST))).toEqual([]);
		expect(ok(h.store.crash(RIVAL))).toHaveLength(1);

		expect(h.store.roomOf(HOST)).toBeNull();
		expect(h.store.landed(HOST)).toEqual({
			ok: false,
			code: 'not-in-room',
		});
		expect(h.store.crash(HOST)).toEqual({
			ok: false,
			code: 'not-in-room',
		});
		expect(h.store.join(RIVAL, h.code)).toEqual({
			ok: false,
			code: 'room-not-found',
		});
		expect(ok(h.store.create(HOST)).code).toMatch(/^[A-Z0-9]{6}$/);
	});
});

/**
 * EN: Groups the ready-handshake and review regression tests.
 * ES: Agrupa las pruebas del handshake ready y regresiones de la revisión.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('ready y regresiones', () => {
	/**
	 * EN: The host who waited in the lobby starts active; pre-go
	 * inactivity does not end the race.
	 * ES: El anfitrión que esperó en el lobby arranca activo; la
	 * inactividad pre-GO no termina la carrera.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('lobby largo no entra en carrera ya inactivo', () => {
		const h = harness();
		const { code } = ok(h.store.create(HOST));
		h.clock.t += 15_000;
		ok(h.store.join(RIVAL, code));

		// Pre-GO manda el timeout de preparación, no la inactividad.
		h.clock.t += 11_000;
		expect(h.store.sweep()).toEqual([]);

		ok(h.store.ready(HOST));
		expect(ok(h.store.ready(RIVAL))).toEqual({ go: true });

		// Tras el GO, ambos quietos 11 s: empate por desconexión.
		h.clock.t += 11_000;
		const ends = h.store.sweep();
		expect(ends).toHaveLength(1);
		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'draw', reason: 'disconnect', landings: 0 },
			{ userId: RIVAL, result: 'draw', reason: 'disconnect', landings: 0 },
		]);
	});

	/**
	 * EN: Ready is idempotent and go fires once, when both are in.
	 * ES: Ready es idempotente y el go sale una vez, con los dos dentro.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('ready de uno no basta; el segundo dispara el go una vez', () => {
		const h = harness();
		const { code } = ok(h.store.create(HOST));
		ok(h.store.join(RIVAL, code));

		expect(ok(h.store.ready(HOST))).toEqual({ go: false });
		expect(ok(h.store.ready(HOST))).toEqual({ go: false });
		expect(ok(h.store.ready(RIVAL))).toEqual({ go: true });
		expect(ok(h.store.ready(RIVAL))).toEqual({ go: false });
	});

	/**
	 * EN: Back-to-back landed frames count once (cooldown).
	 * ES: Los landed seguidos cuentan una vez (enfriamiento).
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el spam de landed en el mismo instante cuenta una vez', () => {
		const h = startedRace();
		expect(ok(h.store.landed(HOST))).toEqual([]);
		expect(ok(h.store.landed(HOST))).toEqual([]);
		expect(ok(h.store.landed(HOST))).toEqual([]);

		const ends = h.store.disconnect(RIVAL);
		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'win', reason: 'disconnect', landings: 1 },
			{ userId: RIVAL, result: 'lose', reason: 'disconnect', landings: 0 },
		]);
	});

	/**
	 * EN: When both go idle, landings decide instead of array order.
	 * ES: Si los dos van inactivos, deciden los aterrizajes, no el orden.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('doble inactividad: gana quien más aterrizajes tiene', () => {
		const h = startedRace();
		ok(h.store.landed(HOST));
		h.clock.t += 11_000;

		const ends = h.store.sweep();
		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'win', reason: 'disconnect', landings: 1 },
			{ userId: RIVAL, result: 'lose', reason: 'disconnect', landings: 0 },
		]);
	});

	/**
	 * EN: A crashed leaver loses even if the rival never landed.
	 * ES: Quien se va estrellado pierde aunque el rival no aterrizara.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('desconexión de un estrellado le da la victoria al rival a cero', () => {
		const h = startedRace();
		expect(ok(h.store.crash(HOST))).toEqual([]);

		const ends = h.store.disconnect(HOST);
		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'lose', reason: 'disconnect', landings: 0 },
			{ userId: RIVAL, result: 'win', reason: 'disconnect', landings: 0 },
		]);
	});

	/**
	 * EN: A crashed player cannot win by the 5-minute fallback.
	 * ES: Un estrellado no puede ganar por el fallback de 5 min.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el estrellado no gana por timeout aunque tenga aterrizajes', () => {
		const h = startedRace();
		ok(h.store.landed(HOST));
		expect(ok(h.store.crash(HOST))).toEqual([]);

		h.clock.t += RACE_TIMEOUT_MS - 1;
		h.store.touch(HOST);
		h.store.touch(RIVAL);
		h.clock.t += 2;
		const ends = h.store.sweep();
		expect(ends[0].outcomes).toEqual([
			{ userId: HOST, result: 'lose', reason: 'timeout', landings: 1 },
			{ userId: RIVAL, result: 'win', reason: 'timeout', landings: 0 },
		]);
	});

	/**
	 * EN: The queue and stale lobbies expire in the sweep.
	 * ES: La cola y los lobbies viejos expiran en el barrido.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('cola y lobby expiran sin actividad', () => {
		const h = harness();
		ok(h.store.queue(HOST));
		h.clock.t += 121_000;
		h.store.sweep();
		expect(h.store.queuedUsers()).toEqual([]);

		const { code } = ok(h.store.create(HOST));
		h.clock.t += 600_001;
		h.store.sweep();
		expect(h.store.join(RIVAL, code)).toEqual({
			ok: false,
			code: 'room-not-found',
		});
	});
});
