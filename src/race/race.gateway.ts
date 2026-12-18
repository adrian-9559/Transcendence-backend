import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { fetchAuthUser } from '../auth/auth.service';
import {
	recordRaceProgress,
	type RaceProgressMetric,
	type RaceUnlock,
} from '../achievements/achievements.service';
import { logger } from '../common/logger';
import { createRaceStore, type RaceEnd, type RaceStore } from './race.rooms';
import {
	raceAuthFrameSchema,
	raceClientFrameSchema,
	type RaceClientFrame,
	type RaceErrorFrame,
	type RacePlayerInfo,
	type RaceServerFrame,
} from './race.types';

/** Cierre cuando el cliente no se autentica en plazo o el token no vale. */
export const CLOSE_AUTH_REQUIRED = 4401;
export const AUTH_TIMEOUT_MS = 5000;
export const HEARTBEAT_MS = 30000;
/** Cadencia del barrido de inactividad (10 s) y fallback (5 min). */
export const SWEEP_INTERVAL_MS = 1000;

interface RaceSocket extends WebSocket {
	userId?: string;
	guestName?: string;
	spectatingCode?: string;
	isAlive?: boolean;
	/** Cerrado por el cliente: ningún frame encolado se procesa ya. */
	closed?: boolean;
}

/** Distancia (unidades) a la que dos naves cuentan como contacto. */
export const RACE_HIT_RADIUS = 1.6;
/** Enfriamiento entre contactos contados del mismo jugador (ms). */
export const RACE_HIT_COOLDOWN_MS = 3_000;
/** Frescura máxima de la posición rival para contar un contacto (ms). */
export const RACE_HIT_FRESH_MS = 2_000;
/** Velocidad máxima plausible entre posiciones (unidades/s). */
export const RACE_MAX_SPEED = 30;

export interface RaceGatewayOptions {
	/** Almacén inyectable para los tests; por defecto uno nuevo. */
	store?: RaceStore;
	authTimeoutMs?: number;
	heartbeatMs?: number;
	sweepIntervalMs?: number;
	/** Registro de logros de carrera inyectable para los tests. */
	recordRaceProgress?: (
		userId: string,
		deltas: Partial<Record<RaceProgressMetric, number>>,
	) => Promise<RaceUnlock[]>;
}

export interface HeartbeatSocket {
	isAlive?: boolean;
	ping: () => void;
	terminate: () => void;
}

/**
 * EN: Runs one heartbeat pass over the given sockets.
 * ES: Ejecuta una pasada de latido sobre los sockets dados.
 * @param clients EN: Sockets to probe with ping. / ES: Sockets a comprobar con ping.
 * @returns EN: Nothing. / ES: Nada.
 */
export function heartbeatTick(clients: Set<HeartbeatSocket>): void {
	for (const socket of clients) {
		if (socket.isAlive === false) {
			socket.terminate();
			continue;
		}
		socket.isAlive = false;
		socket.ping();
	}
}

/**
 * EN: Normalizes a ws RawData frame to text.
 * ES: Normaliza un frame RawData de ws a texto.
 * @param raw EN: Raw frame payload. / ES: Contenido crudo del frame.
 * @returns EN: Text as-is for strings / UTF-8 text for buffers, arrays and views. / ES: Texto tal cual para cadenas / texto UTF-8 para buffers, arrays y vistas.
 */
function rawDataToString(raw: RawData): string {
	if (typeof raw === 'string') return raw;
	if (Buffer.isBuffer(raw)) return raw.toString('utf-8');
	if (Array.isArray(raw)) return Buffer.concat(raw).toString('utf-8');
	return Buffer.from(raw).toString('utf-8');
}

/**
 * EN: Attaches the race WebSocket gateway to an existing HTTP server.
 * ES: Conecta el gateway WebSocket de carreras a un servidor HTTP existente.
 * @param server EN: HTTP server receiving /api/race upgrades. / ES: Servidor HTTP que recibe upgrades a /api/race.
 * @param options EN: Store and timeout overrides. / ES: Overrides de almacén y tiempos.
 * @returns EN: Close function and the race store. / ES: Función de cierre y el almacén de carreras.
 */
export function attachRaceGateway(
	server: HttpServer,
	options: RaceGatewayOptions = {},
): { close: () => Promise<void>; store: RaceStore } {
	const store = options.store ?? createRaceStore();
	const recordRace = options.recordRaceProgress ?? recordRaceProgress;
	const authTimeoutMs = options.authTimeoutMs ?? AUTH_TIMEOUT_MS;
	const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
	const sweepIntervalMs = options.sweepIntervalMs ?? SWEEP_INTERVAL_MS;
	const wss = new WebSocketServer({
		noServer: true,
		path: '/api/race',
		maxPayload: 64 * 1024,
	});

	/**
	 * EN: Handles only this gateway's upgrades; the rest are ignored.
	 * ES: Atiende solo los upgrades de ESTE gateway; el resto se ignora.
	 *
	 * Con `server`, `ws` recibe TODOS los upgrades y `handleUpgrade`
	 * aborta con400 los que no son de su path: con dos gateways en el
	 * mismo servidor (chat + race), cada uno rompía la conexión del
	 * otro —400 al race, "Invalid frame header" al chat—. Con
	 * `noServer` el despacho es nuestro y el resto pasa de largo.
	 */
	const onUpgrade = (
		req: IncomingMessage,
		socket: Duplex,
		head: Buffer,
	): void => {
		if (!wss.shouldHandle(req)) return;
		wss.handleUpgrade(req, socket, head, (client) => {
			wss.emit('connection', client, req);
		});
	};
	server.on('upgrade', onUpgrade);
	const socketsByUser = new Map<string, Set<RaceSocket>>();
	/** Nombre visible de los invitados conectados, por id de jugador. */
	const guestNames = new Map<string, string>();
	/** Nombre/avatar del piloto con cuenta, cacheados al autenticar. */
	const accountProfiles = new Map<
		string,
		{ name: string; avatarUrl: string | null }
	>();
	/** Espectadores por código de sala (sin plaza: solo reciben). */
	const spectatorsByCode = new Map<string, Set<RaceSocket>>();
	/** Última posición conocida por jugador (para contactos ACH-006/007). */
	const lastPosByUser = new Map<string, { x: number; y: number; at: number }>();
	const hitsByUser = new Map<string, number>();
	const lastHitAtByUser = new Map<string, number>();
	/** Última presencia difundida (no se repite si no cambió nada). */
	let lastPresence: { waiting: number; online: number } | null = null;

	/**
	 * EN: Builds the wire player info for joined/start frames.
	 * ES: Arma la info de jugador para los frames joined/start.
	 * @param userId EN: Player id (account uuid or `guest:<id>`). / ES: Id del jugador.
	 * @returns EN: Player info with display name. / ES: Info con nombre visible.
	 */
	function playerInfo(userId: string): RacePlayerInfo {
		if (userId.startsWith('guest:')) {
			return {
				id: userId,
				name: guestNames.get(userId) ?? 'PILOT',
				guest: true,
				avatarUrl: null,
			};
		}
		const profile = accountProfiles.get(userId);
		return {
			id: userId,
			name: profile?.name ?? 'PILOT',
			guest: false,
			avatarUrl: profile?.avatarUrl ?? null,
		};
	}

	/**
	 * EN: Sends one server frame when the socket is still open.
	 * ES: Envía un frame de servidor si el socket sigue abierto.
	 * @param socket EN: Target socket. / ES: Socket de destino.
	 * @param frame EN: Frame to serialize. / ES: Frame a serializar.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function sendFrame(socket: RaceSocket, frame: RaceServerFrame): void {
		if (socket.readyState === WebSocket.OPEN) {
			socket.send(JSON.stringify(frame));
		}
	}

	/**
	 * EN: Sends an error frame when the socket is still open.
	 * ES: Envía un frame de error si el socket sigue abierto.
	 * @param socket EN: Socket receiving the error. / ES: Socket que recibe el error.
	 * @param code EN: Error code to report. / ES: Código de error a informar.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function sendError(socket: RaceSocket, code: RaceErrorFrame['code']): void {
		sendFrame(socket, { t: 'error', code });
	}

	/**
	 * EN: Sends a frame to every open socket of a user.
	 * ES: Envía un frame a todos los sockets abiertos de un usuario.
	 * @param userId EN: Recipient user id. / ES: Id del usuario destinatario.
	 * @param frame EN: Frame to serialize. / ES: Frame a serializar.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function sendToUser(userId: string, frame: RaceServerFrame): void {
		const peers = socketsByUser.get(userId);
		if (!peers) return;
		for (const peer of peers) sendFrame(peer, frame);
	}

	/**
	 * EN: Sends a frame to every spectator of a room code.
	 * ES: Envía un frame a todos los espectadores de un código de sala.
	 * @param code EN: Room code. / ES: Código de sala.
	 * @param frame EN: Frame to serialize. / ES: Frame a serializar.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function sendToSpectators(code: string, frame: RaceServerFrame): void {
		const peers = spectatorsByCode.get(code);
		if (!peers) return;
		for (const peer of peers) sendFrame(peer, frame);
	}

	/**
	 * EN: Broadcasts live presence (online distinct pilots + queue length).
	 * ES: Difunde la presencia en vivo (pilotos distintos en línea + cola).
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function broadcastQueueStatus(): void {
		// En línea = pilotos con algún socket no-espectador abierto.
		let online = 0;
		for (const peers of socketsByUser.values()) {
			let playing = false;
			for (const peer of peers) {
				if (!peer.spectatingCode) playing = true;
			}
			if (playing) online += 1;
		}
		const waiting = store.queuedUsers().length;
		if (
			lastPresence &&
			lastPresence.waiting === waiting &&
			lastPresence.online === online
		) {
			return;
		}
		lastPresence = { waiting, online };
		const frame: RaceServerFrame = {
			t: 'queue-status',
			waiting,
			online,
		};
		for (const peers of socketsByUser.values()) {
			for (const peer of peers) sendFrame(peer, frame);
		}
	}

	/**
	 * EN: Detaches every spectator of a finished room (code can be reused).
	 * ES: Suelta a todos los espectadores de una sala terminada (el código puede reusarse).
	 * @param code EN: Finished room code. / ES: Código de la sala terminada.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function cleanupSpectators(code: string): void {
		const peers = spectatorsByCode.get(code);
		if (!peers) return;
		for (const peer of peers) peer.spectatingCode = undefined;
		spectatorsByCode.delete(code);
	}

	/**
	 * EN: Announces one race end to both players with relative results.
	 * ES: Anuncia un fin de carrera a ambos jugadores con resultados relativos.
	 *
	 * Antes de avisar, el resultado alimenta los logros del piloto
	 * (jugada, victoria/empate y aterrizajes limpios de la carrera) y
	 * lo desbloqueado viaja en el propio frame `ended`. Un fallo al
	 * registrar nunca rompe la carrera: se anota y se avisa sin logros.
	 * @param ends EN: Ends produced by the arbiter. / ES: Fines producidos por el árbitro.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	async function sendEnds(ends: RaceEnd[]): Promise<void> {
		for (const end of ends) {
			// Snapshot síncrono al cerrar: contadores de ESTA carrera,
			// leídos y borrados sin await de por medio (otra carrera del
			// mismo usuario no puede mezclar sus números aquí).
			const hitsSnapshot = new Map<string, number>();
			for (const outcome of end.outcomes) {
				hitsSnapshot.set(outcome.userId, hitsByUser.get(outcome.userId) ?? 0);
				hitsByUser.delete(outcome.userId);
				lastHitAtByUser.delete(outcome.userId);
				lastPosByUser.delete(outcome.userId);
			}
			// Registro de ambos pilotos en paralelo: el `ended` de cada
			// uno no espera al de su rival.
			const unlockedByUser = new Map<string, RaceUnlock[]>();
			await Promise.all(
				end.outcomes.map(
					async (outcome): Promise<void> => {
						let unlocked: RaceUnlock[] = [];
						if (!outcome.userId.startsWith('guest:')) {
							try {
								unlocked = await recordRace(outcome.userId, {
									racePlayed: 1,
									raceWins: outcome.result === 'win' ? 1 : 0,
									raceDraws: outcome.result === 'draw' ? 1 : 0,
									// Autoritativos del árbitro, no del cliente.
									raceCleanLandings: outcome.landings,
									raceHits: hitsSnapshot.get(outcome.userId) ?? 0,
								});
							} catch (error) {
								logger.warn(
									`Race achievements could not be recorded for ${outcome.userId}: ${
										error instanceof Error ? error.message : String(error)
									}`,
								);
							}
						}
						unlockedByUser.set(outcome.userId, unlocked);
					},
				),
			);
			for (const outcome of end.outcomes) {
				sendToUser(outcome.userId, {
					t: 'ended',
					result: outcome.result,
					reason: outcome.reason,
					unlocked: unlockedByUser.get(outcome.userId) ?? [],
				});
			}
			// Espectadores: fin neutro, sin resultado relativo ni logros,
			// y fuera: el socket queda libre para jugar otra sala.
			sendToSpectators(end.code, {
				t: 'ended',
				result: 'draw',
				reason: end.outcomes[0]?.reason ?? 'disconnect',
				unlocked: [],
			});
			cleanupSpectators(end.code);
		}
	}

	/**
	 * EN: Starts the race for both players with the shared seed.
	 * ES: Arranca la carrera para ambos jugadores con la semilla compartida.
	 * @param seed EN: Terrain seed shared by both clients. / ES: Semilla de terreno compartida.
	 * @param players EN: Host and joiner user ids. / ES: Ids del anfitrión y del segundo jugador.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	function sendStart(
		seed: number,
		players: [string, string],
		code: string,
	): void {
		const [host, joiner] = players;
		sendToUser(host, {
			t: 'start',
			code,
			seed,
			you: playerInfo(host),
			opponent: playerInfo(joiner),
		});
		sendToUser(joiner, {
			t: 'start',
			code,
			seed,
			you: playerInfo(joiner),
			opponent: playerInfo(host),
		});
		sendToSpectators(code, {
			t: 'start',
			code,
			seed,
			you: playerInfo(host),
			opponent: playerInfo(joiner),
		});
	}

	/**
	 * EN: Runs one validated frame against the store and answers.
	 * ES: Ejecuta un frame validado contra el almacén y responde.
	 * @param socket EN: Authenticated sender socket. / ES: Socket autenticado del emisor.
	 * @param frame EN: Parsed client frame. / ES: Frame del cliente interpretado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	async function dispatch(
		socket: RaceSocket,
		frame: RaceClientFrame,
	): Promise<void> {
		const userId = socket.userId;
		if (userId === undefined) return;
		// Un espectador solo mira: sus frames de juego no cuentan ni estorban.
		if (
			socket.spectatingCode &&
			frame.t !== 'spectate' &&
			frame.t !== 'leave' &&
			frame.t !== 'ping'
		) {
			return;
		}
		store.touch(userId);
		switch (frame.t) {
			case 'ping': {
				sendFrame(socket, { t: 'pong' });
				return;
			}
			case 'create': {
				const created = store.create(userId);
				if (!created.ok) {
					sendError(socket, created.code);
					return;
				}
				sendFrame(socket, { t: 'created', code: created.value.code });
				return;
			}
			case 'join': {
				const joined = store.join(userId, frame.code);
				if (!joined.ok) {
					sendError(socket, joined.code);
					return;
				}
				const { code, seed, players } = joined.value;
				const [host, joiner] = players;
				sendToUser(host, {
					t: 'joined',
					code,
					opponent: playerInfo(joiner),
				});
				sendToUser(joiner, {
					t: 'joined',
					code,
					opponent: playerInfo(host),
				});
				sendStart(seed, players, code);
				return;
			}
			case 'spectate': {
				// Un piloto sentado en una sala no especta otra con el
				// mismo socket: sus frames de juego quedarían mudos
				// conservando la plaza hasta el timeout. Estar solo en
				// la cola no bloquea: espectar lo saca de la cola.
				if (store.roomOf(userId) && !store.releaseStaleLobby(userId)) {
					sendError(socket, 'already-in-room');
					return;
				}
				const view = store.roomByCode(frame.code);
				if (!view) {
					sendError(socket, 'room-not-found');
					return;
				}
				store.dequeue(userId);
				if (socket.spectatingCode) {
					const oldPeers = spectatorsByCode.get(socket.spectatingCode);
					oldPeers?.delete(socket);
					if (oldPeers && oldPeers.size === 0) {
						spectatorsByCode.delete(socket.spectatingCode);
					}
				}
				socket.spectatingCode = view.code;
				let peers = spectatorsByCode.get(view.code);
				if (!peers) {
					peers = new Set();
					spectatorsByCode.set(view.code, peers);
				}
				peers.add(socket);
				if (view.status === 'racing') {
					sendFrame(socket, {
						t: 'start',
						code: view.code,
						seed: view.seed,
						you: playerInfo(view.players[0]),
						opponent: playerInfo(view.players[1] ?? view.players[0]),
					});
				} else {
					sendFrame(socket, {
						t: 'joined',
						code: view.code,
						opponent: playerInfo(view.players[0]),
					});
				}
				broadcastQueueStatus();
				return;
			}
			case 'queue': {
				const queued = store.queue(userId);
				if (!queued.ok) {
					sendError(socket, queued.code);
					return;
				}
				sendFrame(socket, { t: 'queued' });
				broadcastQueueStatus();
				if (queued.value.kind === 'matched') {
					const { code, seed, players } = queued.value.start;
					sendStart(seed, players, code);
				}
				return;
			}
			case 'progress': {
				const relay = store.progress(userId);
				if (!relay.ok) {
					sendError(socket, relay.code);
					return;
				}
				const now = Date.now();
				// Un jugador estrellado no sigue “volando” ni farmea
				// contactos: su telemetría se ignora entera.
				if (!relay.value.crashed) {
					const myPrev = lastPosByUser.get(userId);
					const rivalPos = lastPosByUser.get(relay.value.opponent);
					// Contacto plausible: posición rival fresca (<2 s),
					// desplazamiento propio a velocidad creíble y
					// enfriamiento entre contactos contados.
					const plausible =
						!myPrev ||
						now - myPrev.at < 50 ||
						Math.hypot(frame.x - myPrev.x, frame.y - myPrev.y) /
							((now - myPrev.at) / 1000) <=
							RACE_MAX_SPEED;
					lastPosByUser.set(userId, { x: frame.x, y: frame.y, at: now });
					if (
						rivalPos &&
						now - rivalPos.at <= RACE_HIT_FRESH_MS &&
						plausible
					) {
						const dist = Math.hypot(
							frame.x - rivalPos.x,
							frame.y - rivalPos.y,
						);
						if (
							dist < RACE_HIT_RADIUS &&
							now - (lastHitAtByUser.get(userId) ?? 0) >=
								RACE_HIT_COOLDOWN_MS
						) {
							hitsByUser.set(
								userId,
								(hitsByUser.get(userId) ?? 0) + 1,
							);
							lastHitAtByUser.set(userId, now);
						}
					}
				}
				if (relay.value.relay) {
					const rivalFrame: RaceServerFrame = {
						t: 'rival',
						// Aterrizajes AUTORITATIVOS del árbitro.
						landings: relay.value.landings,
						x: frame.x,
						y: frame.y,
						state: frame.state,
						playerId: userId,
						...(frame.thrust !== undefined
							? { thrust: frame.thrust }
							: {}),
						...(frame.angle !== undefined ? { angle: frame.angle } : {}),
					};
					sendToUser(relay.value.opponent, rivalFrame);
					const code = store.roomOf(userId)?.code;
					if (code) sendToSpectators(code, rivalFrame);
				}
				return;
			}
			case 'leave': {
				// Salida explícita: libera plaza/cola/espectación YA, sin
				// depender de cuándo se procese el cierre del socket
				// (la presencia puede reconectar antes y, con el cierre
				// tardío, la plaza quedaría ocupada para siempre).
				if (socket.spectatingCode) {
					const peers = spectatorsByCode.get(socket.spectatingCode);
					peers?.delete(socket);
					if (peers && peers.size === 0) {
						spectatorsByCode.delete(socket.spectatingCode);
					}
					socket.spectatingCode = undefined;
				}
				const ends = store.disconnect(userId);
				await sendEnds(ends);
				broadcastQueueStatus();
				return;
			}
			case 'rematch': {
				const outcome = store.rematch(userId);
				if (!outcome.ok) {
					sendError(socket, outcome.code);
					return;
				}
				if (outcome.value.kind === 'offered') {
					// El rival ve la propuesta en su pantalla de fin.
					sendToUser(outcome.value.opponent, {
						t: 'rematch-offer',
						opponent: playerInfo(userId),
					});
					return;
				}
				const { code, seed, players } = outcome.value.start;
				sendStart(seed, players, code);
				return;
			}
			case 'ready': {
				const ready = store.ready(userId);
				if (!ready.ok) {
					sendError(socket, ready.code);
					return;
				}
				if (ready.value.go) {
					const view = store.roomOf(userId);
					for (const playerId of view?.players ?? []) {
						sendToUser(playerId, { t: 'go' });
					}
					if (view) sendToSpectators(view.code, { t: 'go' });
				}
				return;
			}
			case 'landed':
			case 'crash': {
				const ends =
					frame.t === 'landed' ? store.landed(userId) : store.crash(userId);
				if (!ends.ok) {
					sendError(socket, ends.code);
					return;
				}
				await sendEnds(ends.value);
				return;
			}
		}
	}

	/**
	 * EN: Validates the auth frame and registers the socket.
	 * ES: Valida el frame de auth y registra el socket.
	 * @param socket EN: Socket pending authentication. / ES: Socket pendiente de autenticación.
	 * @param parsed EN: Parsed frame payload. / ES: Contenido del frame interpretado.
	 * @param authTimer EN: Timer closed after successful auth. / ES: Temporizador cancelado tras auth correcta.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	async function handleAuth(
		socket: RaceSocket,
		parsed: unknown,
		authTimer: NodeJS.Timeout,
	): Promise<void> {
		const auth = raceAuthFrameSchema.safeParse(parsed);
		if (!auth.success) {
			sendError(socket, 'unauthorized');
			socket.close(CLOSE_AUTH_REQUIRED, 'Authentication required');
			return;
		}
		/* Invitado sin cuenta: identidad efímera declarada por el
		   cliente. Sin persistencia ni ranking: solo ocupa una plaza
		   en la sala/cola como cualquier jugador. */
		if ('guest' in auth.data) {
			const guestId = `guest:${auth.data.guest.id}`;
			// Identidad invitada única en vivo: el id viaja en los frames
			// `start` al rival/espectadores, así que una segunda auth con
			// el mismo id mientras la primera vive sería robo de asiento.
			const livePeers = socketsByUser.get(guestId);
			if (livePeers && livePeers.size > 0) {
				sendError(socket, 'unauthorized');
				socket.close(CLOSE_AUTH_REQUIRED, 'Guest session already connected');
				return;
			}
			const displayName =
				auth.data.guest.name
					.replace(/[\u0000-\u001f\u007f]/g, ' ')
					.trim()
					.slice(0, 24) || 'PILOTO';
			socket.userId = guestId;
			socket.guestName = displayName;
			guestNames.set(guestId, displayName);
			clearTimeout(authTimer);
			let peers = socketsByUser.get(guestId);
			if (!peers) {
				peers = new Set();
				socketsByUser.set(guestId, peers);
			}
			peers.add(socket);
			broadcastQueueStatus();
			return;
		}
		try {
			const user = await fetchAuthUser(auth.data.token);
			// Cerrado durante la validación: no registrar un zombi que
			// nadie limpiará (su `close` ya pasó sin userId).
			if (socket.closed) return;
			socket.userId = user.id;
			const meta =
				(user as { user_metadata?: Record<string, unknown> })
					.user_metadata ?? {};
			const metaName = ['full_name', 'name', 'user_name'].find(
				(key): key is string =>
					typeof meta[key] === 'string' && meta[key].trim() !== '',
			);
			accountProfiles.set(user.id, {
				name: metaName ? String(meta[metaName]).trim() : 'PILOT',
				avatarUrl:
					typeof meta.avatar_url === 'string' ? meta.avatar_url : null,
			});
			clearTimeout(authTimer);
			let peers = socketsByUser.get(user.id);
			if (!peers) {
				peers = new Set();
				socketsByUser.set(user.id, peers);
			}
			peers.add(socket);
			broadcastQueueStatus();
		} catch {
			sendError(socket, 'unauthorized');
			socket.close(CLOSE_AUTH_REQUIRED, 'Invalid token');
		}
	}

	/**
	 * EN: Parses one raw frame and routes it to auth or race dispatch.
	 * ES: Interpreta un frame crudo y lo deriva a auth o a la despacha de carrera.
	 * @param socket EN: Socket that sent the frame. / ES: Socket que envió el frame.
	 * @param raw EN: Frame payload as text. / ES: Contenido del frame como texto.
	 * @param authTimer EN: Timer closed after successful auth. / ES: Temporizador cancelado tras auth correcta.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	async function handleMessage(
		socket: RaceSocket,
		raw: string,
		authTimer: NodeJS.Timeout,
	): Promise<void> {
		// Tras el cierre, ningún frame encolado resucita al usuario.
		if (socket.closed) return;
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			sendError(socket, 'bad-frame');
			return;
		}
		if (!socket.userId) {
			// El frame llegó a tiempo: la latencia de validación no cuenta.
			clearTimeout(authTimer);
			await handleAuth(socket, parsed, authTimer);
			return;
		}
		const frame = raceClientFrameSchema.safeParse(parsed);
		if (!frame.success) {
			sendError(socket, 'bad-frame');
			return;
		}
		await dispatch(socket, frame.data);
	}

	wss.on(
		'connection',
		/**
		 * EN: Registers a new socket and enforces the auth timeout.
		 * ES: Registra un socket nuevo y aplica el tiempo límite de auth.
		 * @param socket EN: Freshly connected race socket. / ES: Socket de carrera recién conectado.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		(socket: RaceSocket) => {
			socket.isAlive = true;
			socket.on(
				'pong',
				/**
				 * EN: Marks the socket as alive after a pong.
				 * ES: Marca el socket como vivo tras un pong.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				() => {
					socket.isAlive = true;
				},
			);

			const authTimer = setTimeout(
				/**
				 * EN: Closes sockets missing the first auth frame in time.
				 * ES: Cierra sockets sin primer frame de auth a tiempo.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				() => {
					socket.close(CLOSE_AUTH_REQUIRED, 'Authentication required');
				},
				authTimeoutMs,
			);
			authTimer.unref();

			// Los frames se procesan en cadena: sin ella, un `create`
			// que llega mientras el auth aún resuelve se leería como
			// frame de auth y cerraría la conexión.
			let chain: Promise<void> = Promise.resolve();
			socket.on(
				'message',
				/**
				 * EN: Queues one raw frame behind the previous handlers.
				 * ES: Encola un frame crudo detrás de los manejadores previos.
				 * @param raw EN: Raw WebSocket frame payload. / ES: Contenido crudo del frame.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				(raw) => {
					chain = chain
						.then(() => handleMessage(socket, rawDataToString(raw), authTimer))
						.catch(
							/**
							 * EN: Keeps the chain alive on unexpected errors.
							 * ES: Mantiene viva la cadena ante errores inesperados.
							 * @param error EN: Error thrown by the handler. / ES: Error lanzado por el manejador.
							 * @returns EN: Nothing. / ES: Nada.
							 */
							(error) => {
								logger.warn(
									`Race frame handling failed: ${
										error instanceof Error ? error.message : String(error)
									}`,
								);
								sendError(socket, 'server-error');
							},
						);
				},
			);
			socket.on(
				'close',
				/**
				 * EN: Unregisters the socket and applies the leave rules.
				 * ES: Da de baja el socket y aplica las reglas de salida.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				() => {
					// Síncrono y primero: ningún frame encolado detrás de
					// un await puede resucitar a este usuario.
					socket.closed = true;
					clearTimeout(authTimer);
					if (socket.spectatingCode) {
						const peers2 = spectatorsByCode.get(socket.spectatingCode);
						peers2?.delete(socket);
						if (peers2 && peers2.size === 0) {
							spectatorsByCode.delete(socket.spectatingCode);
						}
						socket.spectatingCode = undefined;
					}
					const userId = socket.userId;
					if (!userId) return;
					const viewBefore = store.roomOf(userId);
					const peers = socketsByUser.get(userId);
					if (peers) {
						peers.delete(socket);
						if (peers.size > 0) return;
						socketsByUser.delete(userId);
						guestNames.delete(userId);
						accountProfiles.delete(userId);
					}
					const ends = store.disconnect(userId);
					// Presencia DESPUÉS del cambio en el almacén (si no,
					// difunde el `waiting` con quien se acaba de ir).
					broadcastQueueStatus();
					void sendEnds(ends);
					/* Lobby abandonado: se avisa al rival y a los
					   espectadores para que vuelvan al menú en vez de
					   esperar para siempre. */
					if (viewBefore?.status === 'lobby') {
						for (const other of viewBefore.players) {
							if (other !== userId) {
								sendToUser(other, { t: 'error', code: 'rival-left' });
							}
						}
						sendToSpectators(viewBefore.code, {
							t: 'error',
							code: 'rival-left',
						});
						cleanupSpectators(viewBefore.code);
						broadcastQueueStatus();
					}
				},
			);
			socket.on(
				'error',
				/**
				 * EN: Ignores socket errors handled later by close.
				 * ES: Ignora errores del socket que cierra después.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				() => {},
			);
		},
	);

	const heartbeat = setInterval(
		/**
		 * EN: Runs the heartbeat pass over all clients.
		 * ES: Ejecuta la pasada de latido sobre todos los clientes.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		() => heartbeatTick(wss.clients as Set<HeartbeatSocket>),
		heartbeatMs,
	);
	heartbeat.unref();

	const sweeper = setInterval(
		/**
		 * EN: Sweeps inactivity and the 5-minute fallback.
		 * ES: Barre inactividad y el fallback de 5 minutos.
		 *
		 * Antes de barrer: empareja con bot a quien lleva demasiado en
		 * cola y anuncia esos arranques. Después del barrido, relaya el
		 * progreso sintético de cada bot a su rival (y espectadores).
		 * @returns EN: Nothing. / ES: Nada.
		 */
		() => {
			void sendEnds(store.sweep());
			// GO por timeout de preparación a quienes falten por avisar.
			for (const userId of store.pollReadyGo()) {
				sendToUser(userId, { t: 'go' });
			}
			broadcastQueueStatus();
		},
		sweepIntervalMs,
	);
	sweeper.unref();

	let closed = false;

	return {
		store,
		/**
		 * EN: Stops timers, flushes live race ends (with a timeout),
		 * then closes every client socket (idempotent).
		 * ES: Para temporizadores, descarga los fines vivos (con timeout) y cierra los sockets (idempotente).
		 * @returns EN: Nothing. / ES: Nada.
		 */
		close: async (): Promise<void> => {
			if (closed) return;
			closed = true;
			clearInterval(heartbeat);
			clearInterval(sweeper);
			// Flush de apagado: `ended` y logros se intentan ANTES de
			// cerrar sockets ni de que main cierre la BD.
			try {
				await Promise.race([
					sendEnds(store.closeAllRacing()),
					new Promise<void>((resolve) => {
						const timer = setTimeout(resolve, 5_000);
						timer.unref();
					}),
				]);
			} catch {
				// El apagado no se bloquea por un flush roto.
			}
			for (const socket of wss.clients as Set<RaceSocket>) {
				socket.closed = true;
				socket.close(1001, 'Server shutting down');
			}
			server.off('upgrade', onUpgrade);
			wss.close();
		},
	};
}
