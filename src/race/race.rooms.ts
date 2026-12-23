import type { RaceErrorCode, RaceEndReason, RaceResult } from './race.types';

/**
 * Almacén de salas de carrera, cola aleatoria y árbitro: lógica pura
 * en memoria, sin I/O, con reloj y aleatoriedad inyectables para los
 * tests. Precedente: chat, instancia única en Render.
 */

/** Longitud del código de sala (6 caracteres alfanuméricos). */
export const RACE_CODE_LENGTH = 6;
/** Inactividad de un jugador en carrera que cuenta como desconexión. */
export const RACE_INACTIVITY_MS = 10_000;
/** Duración máxima de una carrera antes del fallback por aterrizajes. */
export const RACE_TIMEOUT_MS = 5 * 60_000;
/** Intervalo mínimo entre relays de `progress` al rival (10 Hz). */
export const RACE_RELAY_INTERVAL_MS = 100;
/** Enfriamiento entre aterrizajes contados del mismo jugador (anti-spam). */
export const RACE_LANDED_COOLDOWN_MS = 2_500;
/** Espera máxima a que ambos pilotos estén listos (Unity cargado). */
export const RACE_READY_TIMEOUT_MS = 30_000;
/** Vida máxima de un lobby sin actividad del anfitrión (10 min). */
export const RACE_LOBBY_TIMEOUT_MS = 10 * 60_000;
/** Vida máxima en la cola aleatoria sin actividad (2 min). */
export const RACE_QUEUE_TIMEOUT_MS = 2 * 60_000;
/** Ventana para aceptar una revancha tras terminar la carrera. */
export const RACE_REMATCH_TTL_MS = 30_000;

const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const CODE_ATTEMPTS = 100;
const SEED_SPACE = 0x7fffffff;

/** Fallo de árbitro/protocolo: el código sirve de frame `error`. */
export interface RaceFailure {
	ok: false;
	code: RaceErrorCode;
}

/** Éxito de una operación del almacén con su valor. */
export type RaceStoreResult<T> = { ok: true; value: T } | RaceFailure;

/** Resultado relativo de un jugador al terminar la carrera. */
export interface RaceOutcome {
	userId: string;
	result: RaceResult;
	reason: RaceEndReason;
	/** Aterrizajes autoritativos del árbitro al cerrar la sala. */
	landings: number;
}

/** Fin de una sala: un `ended` por jugador, ya cerrada la sala. */
export interface RaceEnd {
	code: string;
	outcomes: RaceOutcome[];
}

/** Información de arranque compartida por los dos jugadores. */
export interface RaceStartInfo {
	code: string;
	seed: number;
	/** Anfitrión (creador o primer emparejado) y segundo jugador. */
	players: [string, string];
}

/** Resultado de `queue`: en cola o emparejado ya con rival. */
export type RaceQueueOutcome =
	{ kind: 'queued' } | { kind: 'matched'; start: RaceStartInfo };

/** Resultado de `rematch`: oferta registrada o sala nueva con el rival. */
export type RaceRematchOutcome =
	| { kind: 'offered'; opponent: string }
	| { kind: 'matched'; start: RaceStartInfo };

/** Decisión de relay de `progress` y a quién mandar el `rival`. */
export interface RaceProgressDecision {
	relay: boolean;
	opponent: string;
	/** Aterrizajes autoritativos (el reclamado por el cliente no vale). */
	landings: number;
	/** El emisor ya explotó: su progreso no se relaya ni cuenta. */
	crashed: boolean;
}

/** Vista de una sala para tests e introspección. */
export interface RaceRoomView {
	code: string;
	seed: number;
	status: 'lobby' | 'racing';
	players: string[];
}

/** Opciones inyectables del almacén (reloj y aleatoriedad). */
export interface RaceStoreOptions {
	/** Generador de aleatoriedad para códigos y semillas. */
	random?: () => number;
	/** Reloj en milisegundos; por defecto `Date.now`. */
	now?: () => number;
	/** Umbral de inactividad; por defecto 10 s. */
	inactivityMs?: number;
	/** Umbral de fallback; por defecto 5 min. */
	timeoutMs?: number;
	/** Intervalo mínimo de relay; por defecto 100 ms. */
	relayIntervalMs?: number;
}

/** Operaciones del almacén de carreras. */
export interface RaceStore {
	/** Crea una sala con el jugador como anfitrión en el lobby. */
	create(userId: string): RaceStoreResult<{ code: string }>;
	/** Une al jugador a la sala del código e inicia la carrera. */
	join(userId: string, rawCode: string): RaceStoreResult<RaceStartInfo>;
	/** Encola al jugador o lo empareja cuando hay dos en cola. */
	queue(userId: string): RaceStoreResult<RaceQueueOutcome>;
	/** Cuenta un aterrizaje bueno y aplica el árbitro. */
	landed(userId: string): RaceStoreResult<RaceEnd[]>;
	/** Registra un crash y aplica el árbitro. */
	crash(userId: string): RaceStoreResult<RaceEnd[]>;
	/** Decide si el `progress` de este jugador se relaya al rival. */
	progress(userId: string): RaceStoreResult<RaceProgressDecision>;
	/** Marca actividad del jugador (todo frame válido la refresca). */
	touch(userId: string): void;
	/** Salida de cola/lobby/carrera; la carrera sigue las reglas. */
	disconnect(userId: string): RaceEnd[];
	/** Barrido de inactividad (>10 s) y fallback (5 min). */
	sweep(): RaceEnd[];
	/** Sala del jugador o null; introspección para los tests. */
	roomOf(userId: string): RaceRoomView | null;
	/** Ids actualmente en la cola aleatoria. */
	queuedUsers(): readonly string[];
	/** Sale de la cola si está (idempotente); no toca salas. */
	dequeue(userId: string): void;
	/** Cierra el lobby vacío propio si lo hay (plaza zombi recuperable). */
	releaseStaleLobby(userId: string): boolean;
	/** Pide revancha con el rival de la última carrera terminada. */
	rematch(userId: string): RaceStoreResult<RaceRematchOutcome>;
	/** Marca al jugador como listo (Unity cargado); `go` cuando van los dos. */
	ready(userId: string): RaceStoreResult<{ go: boolean }>;
	/** Usuarios a los que avisar `go` por timeout de preparación (drenado). */
	pollReadyGo(): string[];
	/** Cierra todas las carreras vivas (flush de apagado del servidor). */
	closeAllRacing(): RaceEnd[];
	/** Vista de la sala por código (espectadores), o null. */
	roomByCode(code: string): RaceRoomView | null;
}

interface RacePlayer {
	userId: string;
	landings: number;
	crashed: boolean;
	lastActivity: number;
	lastRelayAt: number;
	/** Último aterrizaje contado (enfriamiento anti-spam). */
	lastLandedAt: number;
}

interface RaceRoom {
	code: string;
	seed: number;
	status: 'lobby' | 'racing';
	players: RacePlayer[];
	startedAt: number;
	/** Pilotos que ya avisaron `ready` (Unity cargado y en vuelo). */
	ready: Set<string>;
	/** Momento del `go` (ambos listos o timeout); null = esperando. */
	goAt: number | null;
}

/**
 * EN: Creates the in-memory race store with injectable clock and RNG.
 * ES: Crea el almacén de carreras en memoria con reloj y aleatoriedad inyectables.
 * @param options EN: Clock, RNG and threshold overrides. / ES: Overrides de reloj, RNG y umbrales.
 * @returns EN: Store with rooms, queue and arbiter. / ES: Almacén con salas, cola y árbitro.
 */
export function createRaceStore(options: RaceStoreOptions = {}): RaceStore {
	const random = options.random ?? Math.random;
	const clock = options.now ?? Date.now;
	const inactivityMs = options.inactivityMs ?? RACE_INACTIVITY_MS;
	const timeoutMs = options.timeoutMs ?? RACE_TIMEOUT_MS;
	const relayIntervalMs = options.relayIntervalMs ?? RACE_RELAY_INTERVAL_MS;

	const rooms = new Map<string, RaceRoom>();
	const roomByPlayer = new Map<string, string>();
	const waiting: string[] = [];
	const waitingSince = new Map<string, number>();
	/** GO por timeout de preparación, pendientes de avisar por el gateway. */
	let pendingReadyGo: string[] = [];
	/**
	 * Parejas recién terminadas que pueden pedirse revancha:
	 * clave ordenada de los dos ids, con quién ya la pidió.
	 */
	const rematchPairs = new Map<
		string,
		{ players: [string, string]; offers: Set<string>; expiresAt: number }
	>();

	/**
	 * EN: Wraps an error code as a failed result.
	 * ES: Envuelve un código de error como resultado fallido.
	 * @param code EN: Error code to report. / ES: Código de error a informar.
	 * @returns EN: Failure result. / ES: Resultado fallido.
	 */
	const fail = (code: RaceErrorCode): RaceFailure => ({ ok: false, code });

	/**
	 * EN: Wraps a value as a successful result.
	 * ES: Envuelve un valor como resultado exitoso.
	 * @param value EN: Success payload. / ES: Contenido del éxito.
	 * @returns EN: Success result. / ES: Resultado exitoso.
	 */
	const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });

	/**
	 * EN: Builds a fresh player with zeroed progress.
	 * ES: Construye un jugador nuevo con progreso a cero.
	 * @param userId EN: Player identifier. / ES: Identificador del jugador.
	 * @returns EN: New player record. / ES: Registro de jugador nuevo.
	 */
	function makePlayer(userId: string): RacePlayer {
		const t = clock();
		return {
			userId,
			landings: 0,
			crashed: false,
			lastActivity: t,
			// Relay permitido ya en el primer frame (t - (t - RACE_RELAY_INTERVAL_MS) = intervalo).
			lastRelayAt: t - relayIntervalMs,
			// Primer aterrizaje permitido sin esperar enfriamiento.
			lastLandedAt: t - RACE_LANDED_COOLDOWN_MS,
		};
	}

	/**
	 * EN: Generates a free 6-character alphanumeric room code.
	 * ES: Genera un código de sala libre de 6 caracteres alfanuméricos.
	 * @returns EN: Unused room code. / ES: Código de sala sin usar.
	 */
	function newCode(): string {
		for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
			let code = '';
			for (let i = 0; i < RACE_CODE_LENGTH; i++) {
				code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
			}
			if (!rooms.has(code)) return code;
		}
		throw new Error('Could not allocate a free race room code');
	}

	/**
	 * EN: Generates a random 31-bit terrain seed.
	 * ES: Genera una semilla de terreno aleatoria de 31 bits.
	 * @returns EN: Integer seed. / ES: Semilla entera.
	 */
	function newSeed(): number {
		return Math.floor(random() * SEED_SPACE);
	}

	/**
	 * EN: Key for an unordered player pair (rematch records).
	 * ES: Clave de una pareja sin orden (registros de revancha).
	 * @param a EN: First player id. / ES: Id del primer jugador.
	 * @param b EN: Second player id. / ES: Id del segundo jugador.
	 * @returns EN: Stable pair key. / ES: Clave de pareja estable.
	 */
	function pairKey(a: string, b: string): string {
		return a < b ? `${a}\n${b}` : `${b}\n${a}`;
	}

	/**
	 * EN: Forgets every pending rematch offer involving the player
	 * (they took another path: create/join/queue).
	 * ES: Olvida las ofertas de revancha pendientes del jugador
	 * (tomó otro camino: crear/unirse/cola).
	 * @param userId EN: Player moving on. / ES: Jugador que sigue otro camino.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function clearRematchFor(userId: string): void {
		for (const [key, record] of rematchPairs) {
			if (record.players.includes(userId)) rematchPairs.delete(key);
		}
	}

	/**
	 * EN: Removes a room and both player mappings.
	 * ES: Elimina una sala y los dos mapeos de jugadores.
	 * @param room EN: Room to close. / ES: Sala a cerrar.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function closeRoom(room: RaceRoom): void {
		rooms.delete(room.code);
		for (const player of room.players) {
			roomByPlayer.delete(player.userId);
		}
	}

	/**
	 * EN: Ends a race with a winner (or draw) and closes the room.
	 * ES: Termina una carrera con ganador (o empate) y cierra la sala.
	 * @param room EN: Racing room to end. / ES: Sala en carrera a terminar.
	 * @param winnerId EN: Winning user id, null for a draw. / ES: Id ganador, null para empate.
	 * @param reason EN: Absolute end reason. / ES: Motivo absoluto de fin.
	 * @returns EN: End payload with both relative outcomes. / ES: Fin con los dos resultados relativos.
	 */
	function endRace(
		room: RaceRoom,
		winnerId: string | null,
		reason: RaceEndReason,
	): RaceEnd {
		const outcomes = room.players.map((player): RaceOutcome => ({
			userId: player.userId,
			result:
				winnerId === null
					? 'draw'
					: player.userId === winnerId
						? 'win'
						: 'lose',
			reason,
			landings: player.landings,
		}));
		// La pareja queda pedible en revancha hasta que expire: los dos
		// botones de revancha de la pantalla de fin la consumen.
		if (room.players.length === 2) {
			const [p0, p1] = room.players;
			rematchPairs.set(pairKey(p0.userId, p1.userId), {
				players: [p0.userId, p1.userId],
				offers: new Set(),
				expiresAt: clock() + RACE_REMATCH_TTL_MS,
			});
		}
		closeRoom(room);
		return { code: room.code, outcomes };
	}

	/**
	 * EN: Ends a race because one player left or went inactive.
	 * ES: Termina una carrera porque un jugador se fue o se inactivó.
	 * @param room EN: Racing room. / ES: Sala en carrera.
	 * @param leaverId EN: Player whose absence ends the race. / ES: Jugador cuya ausencia termina la carrera.
	 * @returns EN: End payload. / ES: Contenido del fin.
	 */
	function endByDisconnect(room: RaceRoom, leaverId: string): RaceEnd {
		const [first, second] = room.players;
		const rival = first.userId === leaverId ? second : first;
		const leaver = first.userId === leaverId ? first : second;
		// Quien se va estrellado ya perdió en el aire: gana el rival
		// aunque no haya aterrizado. Si no, rival con aterrizajes gana;
		// con cero, empate directo.
		return endRace(
			room,
			leaver.crashed || rival.landings >= 1 ? rival.userId : null,
			'disconnect',
		);
	}

	/**
	 * EN: Ends a race by the 5-minute fallback on landings.
	 * ES: Termina una carrera por el fallback de 5 min por aterrizajes.
	 * @param room EN: Racing room. / ES: Sala en carrera.
	 * @returns EN: End payload. / ES: Contenido del fin.
	 */
	function endByTimeout(room: RaceRoom): RaceEnd {
		const [a, b] = room.players;
		// Un jugador estrellado no gana por fallback: sigue en pie el otro.
		const winner =
			a.crashed !== b.crashed
				? a.crashed
					? b.userId
					: a.userId
				: a.landings === b.landings
					? null
					: a.landings > b.landings
						? a.userId
						: b.userId;
		return endRace(room, winner, 'timeout');
	}

	/**
	 * EN: Creates a lobby room with the player as host.
	 * ES: Crea una sala en lobby con el jugador como anfitrión.
	 * @param userId EN: Host user id. / ES: Id del usuario anfitrión.
	 * @returns EN: New room code or an already-in-room failure. / ES: Código de sala nuevo o fallo already-in-room.
	 */
	function create(userId: string): RaceStoreResult<{ code: string }> {
		// Un lobby propio vacío de una salida anterior no es "estar en
		// una sala": se cierra y se crea la nueva.
		if (roomByPlayer.has(userId) && !releaseStaleLobby(userId)) {
			return fail('already-in-room');
		}
		const code = newCode();
		// Estar solo en la cola no es estar en una sala: crear una sala
		// lo saca de la cola en vez de fallarle "ya estás en una sala".
		dequeue(userId);
		clearRematchFor(userId);
		const room: RaceRoom = {
			code,
			seed: newSeed(),
			status: 'lobby',
			players: [makePlayer(userId)],
			startedAt: 0,
			ready: new Set(),
			goAt: null,
		};
		rooms.set(code, room);
		roomByPlayer.set(userId, code);
		return ok({ code });
	}

	/**
	 * EN: Seats the player in the coded room and starts the race.
	 * ES: Sienta al jugador en la sala del código y arranca la carrera.
	 * @param userId EN: Joining user id. / ES: Id del usuario que entra.
	 * @param rawCode EN: Code as sent, uppercased before validation. / ES: Código tal cual llega, en mayúsculas antes de validar.
	 * @returns EN: Start info or a code/room failure. / ES: Info de arranque o fallo de código/sala.
	 */
	function join(
		userId: string,
		rawCode: string,
	): RaceStoreResult<RaceStartInfo> {
		const code = rawCode.toUpperCase();
		if (code.length !== RACE_CODE_LENGTH || !/^[A-Z0-9]+$/.test(code)) {
			return fail('invalid-code');
		}
		const room = rooms.get(code);
		if (!room) return fail('room-not-found');
		if (room.status !== 'lobby' || room.players.length >= 2) {
			return fail('room-full');
		}
		// Unirse a la propia sala es ya estar en ella (nada que liberar).
		if (roomByPlayer.get(userId) === code) {
			return fail('already-in-room');
		}
		if (roomByPlayer.has(userId) && !releaseStaleLobby(userId)) {
			return fail('already-in-room');
		}
		// Solo-en-cola: unirse lo saca de la cola (no es "ya en sala").
		dequeue(userId);
		clearRematchFor(userId);
		room.players.push(makePlayer(userId));
		room.status = 'racing';
		room.startedAt = clock();
		// El anfitrión creó la sala hace un rato: sin refrescar su
		// actividad, el primer barrido lo declararía desconectado.
		for (const player of room.players) {
			player.lastActivity = room.startedAt;
		}
		roomByPlayer.set(userId, code);
		return ok({
			code,
			seed: room.seed,
			players: [room.players[0].userId, userId],
		});
	}

	/**
	 * EN: Enqueues the player or pairs the first two waiting ones.
	 * ES: Encola al jugador o empareja a los dos primeros en espera.
	 * @param userId EN: Queueing user id. / ES: Id del usuario que se encola.
	 * @returns EN: Queued marker or the matched start info. / ES: Marcador de en cola o la info del empareje.
	 */
	function queue(userId: string): RaceStoreResult<RaceQueueOutcome> {
		if (roomByPlayer.has(userId) && !releaseStaleLobby(userId)) {
			return fail('already-in-room');
		}
		if (waiting.includes(userId)) return ok({ kind: 'queued' });
		waiting.push(userId);
		waitingSince.set(userId, clock());
		if (waiting.length < 2) return ok({ kind: 'queued' });
		const [host, other] = [waiting[0], waiting[1]];
		// Código y semilla ANTES de mutar la cola: si `newCode` lanza,
		// nadie pierde su sitio en silencio.
		const code = newCode();
		const seed = newSeed();
		waiting.splice(0, 2);
		waitingSince.delete(host);
		waitingSince.delete(other);
		// Emparejar con otro rival cancela cualquier revancha pendiente.
		clearRematchFor(host);
		clearRematchFor(other);
		const room: RaceRoom = {
			code,
			seed,
			status: 'racing',
			players: [makePlayer(host), makePlayer(other)],
			startedAt: clock(),
			ready: new Set(),
			goAt: null,
		};
		rooms.set(code, room);
		roomByPlayer.set(host, code);
		roomByPlayer.set(other, code);
		return ok({
			kind: 'matched',
			start: { code, seed: room.seed, players: [host, other] },
		});
	}

	/**
	 * EN: Resolves the racing seat of a player for the arbiter.
	 * ES: Resuelve el asiento en carrera de un jugador para el árbitro.
	 * @param userId EN: Player identifier. / ES: Identificador del jugador.
	 * @returns EN: Room with me and rival, or a not-in-room failure. / ES: Sala con yo y rival, o fallo not-in-room.
	 */
	function requireRacing(
		userId: string,
	): RaceStoreResult<{ room: RaceRoom; me: RacePlayer; rival: RacePlayer }> {
		const code = roomByPlayer.get(userId);
		const room = code === undefined ? undefined : rooms.get(code);
		if (!room || room.status !== 'racing') return fail('not-in-room');
		const [first, second] = room.players;
		return first.userId === userId
			? ok({ room, me: first, rival: second })
			: ok({ room, me: second, rival: first });
	}

	/**
	 * EN: Counts a good landing and applies the arbiter.
	 * ES: Cuenta un buen aterrizaje y aplica el árbitro.
	 * @param userId EN: Landing player id. / ES: Id del jugador que aterriza.
	 * @returns EN: Ends triggered by the landing or a failure. / ES: Fines provocados por el aterrizaje o un fallo.
	 */
	function landed(userId: string): RaceStoreResult<RaceEnd[]> {
		const seat = requireRacing(userId);
		if (!seat.ok) return seat;
		const { room, me, rival } = seat.value;
		// Quien ya explotó no puede aterrizar: su telemetría posterior no cuenta.
		if (me.crashed) return ok([]);
		// Enfriamiento anti-spam: un descenso real dura segundos; los
		// `landed` seguidos en el mismo instante no suman.
		const t = clock();
		if (t - me.lastLandedAt < RACE_LANDED_COOLDOWN_MS) return ok([]);
		me.lastLandedAt = t;
		me.landings += 1;
		return rival.crashed
			? ok([endRace(room, me.userId, 'landed-well')])
			: ok([]);
	}

	/**
	 * EN: Registers a crash and applies the crash rule tree.
	 * ES: Registra un crash y aplica el árbol de reglas de crash.
	 * @param userId EN: Crashing player id. / ES: Id del jugador que explota.
	 * @returns EN: Ends triggered by the crash or a failure. / ES: Fines provocados por el crash o un fallo.
	 */
	function crash(userId: string): RaceStoreResult<RaceEnd[]> {
		const seat = requireRacing(userId);
		if (!seat.ok) return seat;
		const { room, me, rival } = seat.value;
		if (rival.crashed) return ok([endRace(room, null, 'both-crashed')]);
		if (rival.landings >= 1) {
			return ok([endRace(room, rival.userId, 'rival-crashed-you-landed')]);
		}
		me.crashed = true;
		return ok([]);
	}

	/**
	 * EN: Decides whether this progress relays to the rival (10 Hz cap).
	 * ES: Decide si este progress se relaya al rival (tope de 10 Hz).
	 * @param userId EN: Progressing player id. / ES: Id del jugador que manda progreso.
	 * @returns EN: Relay decision with the rival id or a failure. / ES: Decisión de relay con el id del rival o un fallo.
	 */
	function progress(userId: string): RaceStoreResult<RaceProgressDecision> {
		const seat = requireRacing(userId);
		if (!seat.ok) return seat;
		const { me, rival } = seat.value;
		const base = {
			opponent: rival.userId,
			landings: me.landings,
			crashed: me.crashed,
		};
		// Estrellado: su nave ya no vuela; nada de su telemetría se relaya.
		if (me.crashed) return ok({ ...base, relay: false });
		const t = clock();
		if (t - me.lastRelayAt < relayIntervalMs) {
			return ok({ ...base, relay: false });
		}
		me.lastRelayAt = t;
		return ok({ ...base, relay: true });
	}

	/**
	 * EN: Refreshes the last activity of a seated player.
	 * ES: Refresca la última actividad de un jugador sentado.
	 * @param userId EN: Player identifier. / ES: Identificador del jugador.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function touch(userId: string): void {
		const t = clock();
		// En cola: el frame recibido también cuenta como actividad
		// (sin esto, la expiración de cola lo echaría en silencio).
		if (waiting.includes(userId)) waitingSince.set(userId, t);
		const code = roomByPlayer.get(userId);
		const room = code === undefined ? undefined : rooms.get(code);
		if (!room) return;
		for (const player of room.players) {
			if (player.userId === userId) player.lastActivity = t;
		}
	}

	/**
	 * EN: Applies the leave rules for queue, lobby or race.
	 * ES: Aplica las reglas de salida de cola, lobby o carrera.
	 * @param userId EN: Leaving player id. / ES: Id del jugador que se va.
	 * @returns EN: Ends caused by the leave, empty when none. / ES: Fines causados por la salida, vacío si no hay.
	 */
	function disconnect(userId: string): RaceEnd[] {
		const queuedAt = waiting.indexOf(userId);
		if (queuedAt >= 0) {
			waiting.splice(queuedAt, 1);
			waitingSince.delete(userId);
			return [];
		}
		const code = roomByPlayer.get(userId);
		const room = code === undefined ? undefined : rooms.get(code);
		if (!room) return [];
		if (room.status === 'lobby') {
			// El lobby siempre tiene una sola plaza: sin él no hay sala.
			closeRoom(room);
			return [];
		}
		return [endByDisconnect(room, userId)];
	}

	/**
	 * EN: Sweeps racing rooms for >10s inactivity and the 5min fallback.
	 * ES: Barre las salas en carrera por inactividad >10 s y fallback de5 min.
	 * @returns EN: Every end caused by this pass. / ES: Todos los fines causados por esta pasada.
	 */
	function sweep(): RaceEnd[] {
		const ends: RaceEnd[] = [];
		const t = clock();
		// Expiración de la cola: sin actividad reciente, fuera (un
		// fantasma en cabeza emparejaría al siguiente con un muerto).
		for (const userId of [...waiting]) {
			if (t - (waitingSince.get(userId) ?? t) > RACE_QUEUE_TIMEOUT_MS) {
				waiting.splice(waiting.indexOf(userId), 1);
				waitingSince.delete(userId);
			}
		}
		// Revancha sin aceptar a tiempo: se olvida sin más.
		for (const [key, record] of rematchPairs) {
			if (record.expiresAt <= t) rematchPairs.delete(key);
		}
		for (const room of [...rooms.values()]) {
			if (room.status === 'lobby') {
				// Lobby abandonado: se cierra en silencio (nadie espera).
				const host = room.players[0];
				if (host && t - host.lastActivity > RACE_LOBBY_TIMEOUT_MS) {
					closeRoom(room);
				}
				continue;
			}
			if (!room.goAt) {
				// Esperando a que ambos estén listos: manda el timeout
				// de preparación (cargar Unity puede llevar >10 s), no
				// la inactividad. Al vencer, GO igualmente y a volar.
				if (t - room.startedAt > RACE_READY_TIMEOUT_MS) {
					room.goAt = t;
					room.startedAt = t;
					for (const p of room.players) pendingReadyGo.push(p.userId);
				}
				continue;
			}
			const idle = room.players.filter(
				(player) => t - player.lastActivity > inactivityMs,
			);
			if (idle.length === 2) {
				// Los dos parados: deciden los aterrizajes o empate.
				const [a, b] = room.players;
				ends.push(
					endRace(
						room,
						a.landings === b.landings
							? null
							: a.landings > b.landings
								? a.userId
								: b.userId,
						'disconnect',
					),
				);
				continue;
			}
			if (idle.length === 1) {
				ends.push(endByDisconnect(room, idle[0].userId));
				continue;
			}
			if (t - room.startedAt > timeoutMs) {
				ends.push(endByTimeout(room));
			}
		}
		return ends;
	}

	/**
	 * EN: Asks for a rematch with the rival of the last finished race.
	 * First ask registers the offer; the rival's ask creates the new
	 * room (fresh seed, same pair).
	 * ES: Pide revancha con el rival de la última carrera terminada.
	 * La primera petición registra la oferta; la del rival crea la sala nueva.
	 * @param userId EN: Asking player id. / ES: Id del jugador que pide.
	 * @returns EN: Offer registered or a matched start, or a failure. / ES: Oferta registrada o arranque emparejado, o un fallo.
	 */
	function rematch(userId: string): RaceStoreResult<RaceRematchOutcome> {
		releaseStaleLobby(userId);
		if (roomByPlayer.has(userId) || waiting.includes(userId)) {
			return fail('already-in-room');
		}
		const t = clock();
		let found: { key: string; players: [string, string]; offers: Set<string> } | null =
			null;
		for (const [key, record] of rematchPairs) {
			if (record.expiresAt <= t) {
				rematchPairs.delete(key);
				continue;
			}
			if (record.players.includes(userId)) {
				found = { key, players: record.players, offers: record.offers };
				break;
			}
		}
		if (!found) return fail('not-in-room');
		const opponent =
			found.players[0] === userId ? found.players[1] : found.players[0];
		found.offers.add(userId);
		// Cada petición renueva la ventana del otro lado.
		const record = rematchPairs.get(found.key);
		if (record) record.expiresAt = t + RACE_REMATCH_TTL_MS;
		if (found.offers.size < 2) return ok({ kind: 'offered', opponent });
		if (roomByPlayer.has(opponent) || waiting.includes(opponent)) {
			// El rival ya se metió en otra historia: oferta muerta.
			rematchPairs.delete(found.key);
			return fail('not-in-room');
		}
		const code = newCode();
		const seed = newSeed();
		rematchPairs.delete(found.key);
		const room: RaceRoom = {
			code,
			seed,
			status: 'racing',
			players: [makePlayer(found.players[0]), makePlayer(found.players[1])],
			startedAt: t,
			ready: new Set(),
			goAt: null,
		};
		rooms.set(code, room);
		roomByPlayer.set(found.players[0], code);
		roomByPlayer.set(found.players[1], code);
		return ok({
			kind: 'matched',
			start: { code, seed, players: found.players },
		});
	}

	/**
	 * EN: Marks a player ready (Unity loaded and flying); when both
	 * are ready the race clock starts and `go` is due.
	 * ES: Marca a un jugador como listo (Unity cargado y volando);
	 * cuando van los dos arranca el reloj y toca `go`.
	 * @param userId EN: Ready player id. / ES: Id del jugador listo.
	 * @returns EN: Whether the race goes now, or a failure. / ES: Si la carrera sale ya, o un fallo.
	 */
	function ready(userId: string): RaceStoreResult<{ go: boolean }> {
		const seat = requireRacing(userId);
		if (!seat.ok) return seat;
		const { room } = seat.value;
		if (room.goAt) return ok({ go: false });
		room.ready.add(userId);
		if (room.ready.size < room.players.length) return ok({ go: false });
		room.goAt = clock();
		room.startedAt = room.goAt;
		return ok({ go: true });
	}

	/**
	 * EN: Drains user ids that must be told `go` after a ready timeout.
	 * ES: Drena los ids a los que avisar `go` tras el timeout de preparación.
	 * @returns EN: User ids pending the go notice. / ES: Ids pendientes del aviso go.
	 */
	function pollReadyGo(): string[] {
		const drained = pendingReadyGo;
		pendingReadyGo = [];
		return drained;
	}

	/**
	 * EN: Ends every live race as a disconnect (server shutdown flush).
	 * ES: Termina todas las carreras vivas como desconexión (flush de apagado).
	 * @returns EN: Every end caused, for the gateway to announce/record. / ES: Todos los fines causados, para anunciarlos/registrarlos.
	 */
	function closeAllRacing(): RaceEnd[] {
		const ends: RaceEnd[] = [];
		for (const room of [...rooms.values()]) {
			if (room.status === 'lobby') {
				closeRoom(room);
				continue;
			}
			ends.push(endByDisconnect(room, room.players[0].userId));
		}
		return ends;
	}

	/**
	 * EN: Returns a read-only view of the player's room, or null.
	 * ES: Devuelve una vista de solo lectura de la sala del jugador, o null.
	 * @param userId EN: Player identifier. / ES: Identificador del jugador.
	 * @returns EN: Room view or null when seated nowhere. / ES: Vista de sala o null si no tiene sala.
	 */
	function roomOf(userId: string): RaceRoomView | null {
		const code = roomByPlayer.get(userId);
		const room = code === undefined ? undefined : rooms.get(code);
		if (!room) return null;
		return {
			code: room.code,
			seed: room.seed,
			status: room.status,
			players: room.players.map((player) => player.userId),
		};
	}

	/**
	 * EN: Returns a read-only view of the room by code (spectators), or null.
	 * ES: Devuelve la vista de la sala por código (espectadores), o null.
	 * @param code EN: Room code as sent. / ES: Código de sala tal cual llega.
	 * @returns EN: Room view or null. / ES: Vista de la sala o null.
	 */
	function roomByCode(code: string): RaceRoomView | null {
		const room = rooms.get(code.toUpperCase());
		if (!room) return null;
		return {
			code: room.code,
			seed: room.seed,
			status: room.status,
			players: room.players.map((player) => player.userId),
		};
	}

	/**
	 * EN: Lists the user ids currently waiting in the queue.
	 * ES: Lista los ids de usuario esperando actualmente en la cola.
	 * @returns EN: Copy of the waiting list. / ES: Copia de la lista de espera.
	 */
	function queuedUsers(): readonly string[] {
		return [...waiting];
	}

	/**
	 * EN: Removes the user from the random queue when present.
	 * ES: Saca al usuario de la cola aleatoria si está.
	 * @param userId EN: Player leaving the queue. / ES: Jugador que sale de la cola.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function dequeue(userId: string): void {
		const at = waiting.indexOf(userId);
		if (at >= 0) waiting.splice(at, 1);
		waitingSince.delete(userId);
	}

	/**
	 * EN: Closes the user's own empty lobby when present (a zombie seat
	 * from an exit whose socket close raced a reconnect).
	 * ES: Cierra el lobby vacío propio si lo hay (plaza zombi de una
	 * salida cuyo cierre de socket cruzó con una reconexión).
	 * @param userId EN: Player id. / ES: Id del jugador.
	 * @returns EN: True when a stale lobby was closed. / ES: Verdadero si se cerró uno.
	 */
	function releaseStaleLobby(userId: string): boolean {
		const code = roomByPlayer.get(userId);
		if (code === undefined) return false;
		const room = rooms.get(code);
		if (
			room &&
			room.status === 'lobby' &&
			room.players.length === 1 &&
			room.players[0].userId === userId
		) {
			closeRoom(room);
			return true;
		}
		return false;
	}

	return {
		create,
		join,
		queue,
		landed,
		crash,
		progress,
		touch,
		disconnect,
		sweep,
		roomOf,
		queuedUsers,
		dequeue,
		releaseStaleLobby,
		rematch,
		ready,
		pollReadyGo,
		closeAllRacing,
		roomByCode,
	};
}
