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
/** Intervalo mínimo entre relays de `progress` al rival (4 Hz). */
export const RACE_RELAY_INTERVAL_MS = 250;
/** Espera máxima en cola aleatoria antes de emparejar con un bot. */
export const RACE_BOT_WAIT_MS = 15_000;
/** Probabilidad de que el bot aterriza en cada barrido (1 s). */
export const RACE_BOT_LAND_CHANCE = 0.03;
/** Avance horizontal del bot por barrido (unidades de mundo). */
export const RACE_BOT_STEP = 0.8;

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

/** Decisión de relay de `progress` y a quién mandar el `rival`. */
export interface RaceProgressDecision {
	relay: boolean;
	opponent: string;
}

/** Progreso sintético de un bot, para relay al humano como `rival`. */
export interface RaceBotProgress {
	botId: string;
	opponent: string;
	x: number;
	y: number;
	landings: number;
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
	/** Intervalo mínimo de relay; por defecto 250 ms. */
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
	/** Empareja con un bot a quien lleva demasiado esperando en cola. */
	pollBotStarts(): RaceStartInfo[];
	/** Progreso sintético de los bots en carrera (para relay). */
	botProgress(): RaceBotProgress[];
	/** Vista de la sala por código (espectadores), o null. */
	roomByCode(code: string): RaceRoomView | null;
}

interface RacePlayer {
	userId: string;
	landings: number;
	crashed: boolean;
	lastActivity: number;
	lastRelayAt: number;
	/** Posición x del bot en su descenso (solo jugadores `bot:`). */
	botX?: number;
}

interface RaceRoom {
	code: string;
	seed: number;
	status: 'lobby' | 'racing';
	players: RacePlayer[];
	startedAt: number;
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
	let pendingBotStarts: RaceStartInfo[] = [];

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
			// Relay permitido ya en el primer frame (t - (t - 250) = 250).
			lastRelayAt: t - relayIntervalMs,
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
	 * EN: Checks whether the player already occupies a seat or the queue.
	 * ES: Comprueba si el jugador ya ocupa una plaza o la cola.
	 * @param userId EN: Player identifier. / ES: Identificador del jugador.
	 * @returns EN: True when seated or queued. / ES: Verdadero si está sentado o en cola.
	 */
	function seated(userId: string): boolean {
		return roomByPlayer.has(userId) || waiting.includes(userId);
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
		}));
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
		// Rival con aterrizajes gana; con cero, empate directo.
		return endRace(
			room,
			rival.landings >= 1 ? rival.userId : null,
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
		const winner =
			a.landings === b.landings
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
		if (seated(userId)) return fail('already-in-room');
		const code = newCode();
		const room: RaceRoom = {
			code,
			seed: newSeed(),
			status: 'lobby',
			players: [makePlayer(userId)],
			startedAt: 0,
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
		if (seated(userId)) return fail('already-in-room');
		const code = rawCode.toUpperCase();
		if (code.length !== RACE_CODE_LENGTH || !/^[A-Z0-9]+$/.test(code)) {
			return fail('invalid-code');
		}
		const room = rooms.get(code);
		if (!room) return fail('room-not-found');
		if (room.status !== 'lobby' || room.players.length >= 2) {
			return fail('room-full');
		}
		room.players.push(makePlayer(userId));
		room.status = 'racing';
		room.startedAt = clock();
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
		if (roomByPlayer.has(userId)) return fail('already-in-room');
		if (waiting.includes(userId)) return ok({ kind: 'queued' });
		waiting.push(userId);
		waitingSince.set(userId, clock());
		if (waiting.length < 2) return ok({ kind: 'queued' });
		const [host, other] = [waiting[0], waiting[1]];
		waiting.splice(0, 2);
		waitingSince.delete(host);
		waitingSince.delete(other);
		const code = newCode();
		const room: RaceRoom = {
			code,
			seed: newSeed(),
			status: 'racing',
			players: [makePlayer(host), makePlayer(other)],
			startedAt: clock(),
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
	 * EN: Decides whether this progress relays to the rival (4 Hz cap).
	 * ES: Decide si este progress se relaya al rival (tope de4 Hz).
	 * @param userId EN: Progressing player id. / ES: Id del jugador que manda progreso.
	 * @returns EN: Relay decision with the rival id or a failure. / ES: Decisión de relay con el id del rival o un fallo.
	 */
	function progress(userId: string): RaceStoreResult<RaceProgressDecision> {
		const seat = requireRacing(userId);
		if (!seat.ok) return seat;
		const { me, rival } = seat.value;
		const t = clock();
		if (t - me.lastRelayAt < relayIntervalMs) {
			return ok({ relay: false, opponent: rival.userId });
		}
		me.lastRelayAt = t;
		return ok({ relay: true, opponent: rival.userId });
	}

	/**
	 * EN: Refreshes the last activity of a seated player.
	 * ES: Refresca la última actividad de un jugador sentado.
	 * @param userId EN: Player identifier. / ES: Identificador del jugador.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function touch(userId: string): void {
		const code = roomByPlayer.get(userId);
		const room = code === undefined ? undefined : rooms.get(code);
		if (!room) return;
		const t = clock();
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
		for (const room of [...rooms.values()]) {
			if (room.status !== 'racing') continue;
			// El bot vuela solo: avanza, refresca actividad y de vez en
			// cuando aterriza (si el rival ya explotó, gana con landed-well).
			const bot = room.players.find((p) => p.userId.startsWith('bot:'));
			if (bot) {
				bot.lastActivity = t;
				bot.botX = (bot.botX ?? 0) + RACE_BOT_STEP;
				if (random() < RACE_BOT_LAND_CHANCE) {
					bot.landings += 1;
					bot.botX = 0;
					const rival = room.players.find((p) => p !== bot);
					if (rival?.crashed) {
						ends.push(endRace(room, bot.userId, 'landed-well'));
						continue;
					}
				}
			}
			const idle = room.players.find(
				(player) => t - player.lastActivity > inactivityMs,
			);
			if (idle) {
				ends.push(endByDisconnect(room, idle.userId));
				continue;
			}
			if (t - room.startedAt > timeoutMs) {
				ends.push(endByTimeout(room));
			}
		}
		return ends;
	}

	/**
	 * EN: Pairs long-waiting queued players with a bot (server-created session).
	 * ES: Empareja con un bot a quienes llevan demasiado en la cola (sesión del servidor).
	 * @returns EN: Starts created by this poll, drained for the gateway to announce. / ES: Arranques creados en esta pasada, drenados para anunciarlos.
	 */
	function pollBotStarts(): RaceStartInfo[] {
		const t = clock();
		while (waiting.length > 0) {
			const userId = waiting[0];
			const since = waitingSince.get(userId) ?? t;
			if (t - since <= RACE_BOT_WAIT_MS) break;
			waiting.shift();
			waitingSince.delete(userId);
			let botId = '';
			for (let attempt = 0; attempt < 100; attempt += 1) {
				const candidate = `bot:${Math.floor(random() * 0xffffff)
					.toString(16)
					.padStart(6, '0')}`;
				if (!roomByPlayer.has(candidate)) {
					botId = candidate;
					break;
				}
			}
			if (!botId) break;
			const bot = makePlayer(botId);
			bot.botX = 0;
			const code = newCode();
			const room: RaceRoom = {
				code,
				seed: newSeed(),
				status: 'racing',
				players: [makePlayer(userId), bot],
				startedAt: t,
			};
			rooms.set(code, room);
			roomByPlayer.set(userId, code);
			roomByPlayer.set(botId, code);
			pendingBotStarts.push({
				code,
				seed: room.seed,
				players: [userId, botId],
			});
		}
		const drained = pendingBotStarts;
		pendingBotStarts = [];
		return drained;
	}

	/**
	 * EN: Synthetic progress of every racing bot, for the gateway to relay.
	 * ES: Progreso sintético de cada bot en carrera, para relay del gateway.
	 * @returns EN: One entry per racing bot. / ES: Una entrada por bot en carrera.
	 */
	function botProgress(): RaceBotProgress[] {
		const out: RaceBotProgress[] = [];
		for (const room of rooms.values()) {
			if (room.status !== 'racing') continue;
			const bot = room.players.find((p) => p.userId.startsWith('bot:'));
			const rival = room.players.find((p) => p !== bot);
			if (!bot || !rival) continue;
			const x = bot.botX ?? 0;
			out.push({
				botId: bot.userId,
				opponent: rival.userId,
				x,
				y: 6 + Math.sin(x * 0.7) * 1.5,
				landings: bot.landings,
			});
		}
		return out;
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
		pollBotStarts,
		botProgress,
		roomByCode,
	};
}
