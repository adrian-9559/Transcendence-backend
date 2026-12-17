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
	token?: string;
	guestName?: string;
	spectatingCode?: string;
	isAlive?: boolean;
}

/** Distancia (unidades) a la que dos naves cuentan como contacto. */
export const RACE_HIT_RADIUS = 1.6;
/** Enfriamiento entre contactos contados del mismo jugador (ms). */
export const RACE_HIT_COOLDOWN_MS = 3_000;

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
): { close: () => void; store: RaceStore } {
	const store = options.store ?? createRaceStore();
	const recordRace = options.recordRaceProgress ?? recordRaceProgress;
	const authTimeoutMs = options.authTimeoutMs ?? AUTH_TIMEOUT_MS;
	const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
	const sweepIntervalMs = options.sweepIntervalMs ?? SWEEP_INTERVAL_MS;
	const wss = new WebSocketServer({ noServer: true, path: '/api/race' });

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
	/** Aterrizajes limpios por jugador en la carrera en curso (para ACH-012). */
	const cleanLandingsByUser = new Map<string, number>();
	/** Espectadores por código de sala (sin plaza: solo reciben). */
	const spectatorsByCode = new Map<string, Set<RaceSocket>>();
	/** Última posición conocida por jugador (para contactos ACH-006/007). */
	const lastPosByUser = new Map<string, { x: number; y: number }>();
	const hitsByUser = new Map<string, number>();
	const lastHitAtByUser = new Map<string, number>();

	/**
	 * EN: Builds the wire player info for joined/start frames.
	 * ES: Arma la info de jugador para los frames joined/start.
	 * @param userId EN: Player id (account uuid or `guest:<id>`). / ES: Id del jugador.
	 * @returns EN: Player info with display name. / ES: Info con nombre visible.
	 */
	function playerInfo(userId: string): RacePlayerInfo {
		return {
			id: userId,
			name: userId.startsWith('bot:')
				? 'BOT'
				: (guestNames.get(userId) ?? 'PILOT'),
			guest: userId.startsWith('guest:'),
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
		const frame: RaceServerFrame = {
			t: 'queue-status',
			waiting: store.queuedUsers().length,
			online: socketsByUser.size,
		};
		for (const peers of socketsByUser.values()) {
			for (const peer of peers) sendFrame(peer, frame);
		}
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
			for (const outcome of end.outcomes) {
				let unlocked: RaceUnlock[] = [];
				if (
					!outcome.userId.startsWith('guest:') &&
					!outcome.userId.startsWith('bot:')
				) {
					const cleanLandings = cleanLandingsByUser.get(outcome.userId) ?? 0;
					try {
						unlocked = await recordRace(outcome.userId, {
							racePlayed: 1,
							raceWins: outcome.result === 'win' ? 1 : 0,
							raceDraws: outcome.result === 'draw' ? 1 : 0,
							raceCleanLandings: cleanLandings,
							raceHits: hitsByUser.get(outcome.userId) ?? 0,
						});
					} catch (error) {
						logger.warn(
							`Race achievements could not be recorded for ${outcome.userId}: ${
								error instanceof Error ? error.message : String(error)
							}`,
						);
					}
				}
				cleanLandingsByUser.delete(outcome.userId);
				hitsByUser.delete(outcome.userId);
				lastHitAtByUser.delete(outcome.userId);
				lastPosByUser.delete(outcome.userId);
				sendToUser(outcome.userId, {
					t: 'ended',
					result: outcome.result,
					reason: outcome.reason,
					unlocked,
				});
			}
			// Espectadores: fin neutro, sin resultado relativo ni logros.
			sendToSpectators(end.code, {
				t: 'ended',
				result: 'draw',
				reason: end.outcomes[0]?.reason ?? 'disconnect',
				unlocked: [],
			});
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
		code?: string,
	): void {
		const [host, joiner] = players;
		sendToUser(host, {
			t: 'start',
			seed,
			you: playerInfo(host),
			opponent: playerInfo(joiner),
		});
		sendToUser(joiner, {
			t: 'start',
			seed,
			you: playerInfo(joiner),
			opponent: playerInfo(host),
		});
		if (code) {
			sendToSpectators(code, {
				t: 'start',
				seed,
				you: playerInfo(host),
				opponent: playerInfo(joiner),
			});
		}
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
				const view = store.roomByCode(frame.code);
				if (!view) {
					sendError(socket, 'room-not-found');
					return;
				}
				if (socket.spectatingCode) {
					spectatorsByCode.get(socket.spectatingCode)?.delete(socket);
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
				// Contacto con el rival: si su última posición conocida está
				// a menos del radio, cuenta un golpe (con enfriamiento).
				const rivalPos = lastPosByUser.get(relay.value.opponent);
				lastPosByUser.set(userId, { x: frame.x, y: frame.y });
				if (rivalPos) {
					const dist = Math.hypot(frame.x - rivalPos.x, frame.y - rivalPos.y);
					const now = Date.now();
					if (
						dist < RACE_HIT_RADIUS &&
						now - (lastHitAtByUser.get(userId) ?? 0) >= RACE_HIT_COOLDOWN_MS
					) {
						hitsByUser.set(userId, (hitsByUser.get(userId) ?? 0) + 1);
						lastHitAtByUser.set(userId, now);
					}
				}
				if (relay.value.relay) {
					const rivalFrame: RaceServerFrame = {
						t: 'rival',
						landings: frame.landings,
						x: frame.x,
						y: frame.y,
						state: frame.state,
					};
					sendToUser(relay.value.opponent, rivalFrame);
					const code = store.roomOf(userId)?.code;
					if (code) sendToSpectators(code, rivalFrame);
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
				if (frame.t === 'landed') {
					cleanLandingsByUser.set(
						userId,
						(cleanLandingsByUser.get(userId) ?? 0) + 1,
					);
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
			socket.userId = user.id;
			socket.token = auth.data.token;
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
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			sendError(socket, 'bad-frame');
			return;
		}
		if (!socket.userId) {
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
							 * @returns EN: Nothing. / ES: Nada.
							 */
							() => {},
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
						broadcastQueueStatus();
					}
					void sendEnds(store.disconnect(userId));
					/* Lobby abandonado con alguien dentro: se le avisa para
					   que vuelva al menú en vez de esperar para siempre. */
					if (viewBefore?.status === 'lobby') {
						for (const other of viewBefore.players) {
							if (other !== userId) {
								sendToUser(other, { t: 'error', code: 'rival-left' });
							}
						}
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
			const starts = store.pollBotStarts();
			for (const s of starts) {
				sendStart(s.seed, s.players, s.code);
			}
			if (starts.length > 0) broadcastQueueStatus();
			void sendEnds(store.sweep());
			for (const bp of store.botProgress()) {
				lastPosByUser.set(bp.botId, { x: bp.x, y: bp.y });
				const frame: RaceServerFrame = {
					t: 'rival',
					landings: bp.landings,
					x: bp.x,
					y: bp.y,
					state: 'flying',
				};
				sendToUser(bp.opponent, frame);
				const code = store.roomOf(bp.opponent)?.code;
				if (code) sendToSpectators(code, frame);
			}
		},
		sweepIntervalMs,
	);
	sweeper.unref();

	let closed = false;

	return {
		store,
		/**
		 * EN: Stops timers and closes every client socket (idempotent).
		 * ES: Detiene temporizadores y cierra cada socket cliente (idempotente).
		 * @returns EN: Nothing. / ES: Nada.
		 */
		close: () => {
			if (closed) return;
			closed = true;
			clearInterval(heartbeat);
			clearInterval(sweeper);
			for (const socket of wss.clients) {
				socket.close(1001, 'Server shutting down');
			}
			server.off('upgrade', onUpgrade);
			wss.close();
		},
	};
}
