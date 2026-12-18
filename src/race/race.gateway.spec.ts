import type { Server as HttpServer } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { fetchAuthUser } from '../auth/auth.service';
import { attachChatGateway } from '../chat/chat.gateway';
import { createRaceStore } from './race.rooms';
import {
	attachRaceGateway,
	heartbeatTick,
	CLOSE_AUTH_REQUIRED,
	type RaceGatewayOptions,
} from './race.gateway';

jest.mock(
	'../auth/auth.service',
	/**
	 * EN: Stubs the auth user fetcher.
	 * ES: Sustituye la obtención del usuario autenticado.
	 * @returns EN: Mocked auth service. / ES: Servicio de auth simulado.
	 */
	() => ({
		fetchAuthUser: jest.fn(),
	}),
);

const HOST = '11111111-1111-4111-8111-111111111111';
const RIVAL = '22222222-2222-4222-8222-222222222222';
const GUEST = '33333333-3333-4333-8333-333333333333';

/**
 * EN: Connects a WebSocket client to the given port.
 * ES: Conecta un cliente WebSocket al puerto dado.
 * @param port EN: Port of the test server. / ES: Puerto del servidor de prueba.
 * @returns EN: Open WebSocket client. / ES: Cliente WebSocket abierto.
 */
function connect(port: number): Promise<WebSocket> {
	return new Promise(
		/**
		 * EN: Resolves with the socket on open and rejects on error.
		 * ES: Resuelve con el socket al abrir y rechaza en error.
		 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
		 * @param reject EN: Promise reject function. / ES: Función reject de la promesa.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		(resolve, reject) => {
			const ws = new WebSocket(`ws://localhost:${port}/api/race`);
			ws.on(
				'open',
				/**
				 * EN: Resolves with the opened socket.
				 * ES: Resuelve con el socket abierto.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				() => resolve(ws),
			);
			ws.on('error', reject);
		},
	);
}

/**
 * EN: Buffered reader so back-to-back frames are never missed: ws can
 * emit several messages in one chunk, before an `await` re-attaches a
 * `once` listener, so frames are queued from a persistent listener.
 * ES: Lector con búfer para no perder frames seguidos: ws puede emitir
 * varios mensajes en un chunk, antes de que un `await` vuelva a
 * adjuntar un listener `once`, así que los frames se encolan desde un
 * listener persistente.
 */
interface MessageBuffer {
	queue: unknown[];
	waiters: Array<(message: unknown) => void>;
}

const messageBuffers = new WeakMap<WebSocket, MessageBuffer>();

/**
 * EN: Waits for the next message of a socket as parsed JSON.
 * ES: Espera el siguiente mensaje de un socket como JSON.
 * @param ws EN: Socket to listen on. / ES: Socket a escuchar.
 * @returns EN: Parsed message payload. / ES: Contenido del mensaje interpretado.
 */
function nextMessage(ws: WebSocket): Promise<unknown> {
	let buffer = messageBuffers.get(ws);
	if (!buffer) {
		buffer = { queue: [], waiters: [] };
		messageBuffers.set(ws, buffer);
		const current = buffer;
		ws.on(
			'message',
			/**
			 * EN: Parses one message and hands it to the next waiter.
			 * ES: Interpreta un mensaje y se lo entrega al siguiente esperador.
			 * @param data EN: Raw message payload. / ES: Contenido crudo del mensaje.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(data) => {
				const text = Buffer.isBuffer(data)
					? data.toString('utf-8')
					: Buffer.from(data as ArrayBuffer).toString('utf-8');
				const parsed: unknown = JSON.parse(text);
				/* La presencia (queue-status) se descarta aquí: los tests
				   esperan frames de protocolo en orden, no presencia. */
				if (
					typeof parsed === 'object' &&
					parsed !== null &&
					(parsed as { t?: unknown }).t === 'queue-status'
				) {
					return;
				}
				const waiter = current.waiters.shift();
				if (waiter) waiter(parsed);
				else current.queue.push(parsed);
			},
		);
	}
	const buffered = buffer.queue.shift();
	if (buffered !== undefined) return Promise.resolve(buffered);
	return new Promise(
		/**
		 * EN: Resolves with the next message once it arrives.
		 * ES: Resuelve con el siguiente mensaje cuando llegue.
		 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		(resolve) => {
			buffer?.waiters.push(resolve);
		},
	);
}

/**
 * EN: Waits for the close frame of a socket.
 * ES: Espera el frame de cierre de un socket.
 * @param ws EN: Socket to watch. / ES: Socket a observar.
 * @returns EN: Close code and reason. / ES: Código y motivo de cierre.
 */
function nextClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
	return new Promise(
		/**
		 * EN: Waits for the close frame and resolves with code and reason.
		 * ES: Espera el frame de cierre y resuelve con código y motivo.
		 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		(resolve) => {
			ws.once(
				'close',
				/**
				 * EN: Resolves with the close code and reason.
				 * ES: Resuelve con el código y motivo de cierre.
				 * @param code EN: Close code. / ES: Código de cierre.
				 * @param reason EN: Close reason buffer. / ES: Motivo de cierre en buffer.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				(code: number, reason: Buffer) =>
					resolve({ code, reason: reason.toString() }),
			);
		},
	);
}

/**
 * EN: Starts an HTTP server on an ephemeral port.
 * ES: Arranca un servidor HTTP en un puerto efímero.
 * @returns EN: Server and its port. / ES: Servidor y su puerto.
 */
async function listen(): Promise<{ server: HttpServer; port: number }> {
	const server = createServer();
	await new Promise<void>(
		/**
		 * EN: Starts listening on an ephemeral port.
		 * ES: Empieza a escuchar en un puerto efímero.
		 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		(resolve) => server.listen(0, resolve),
	);
	const address = server.address();
	if (address === null || typeof address === 'string') {
		throw new Error('No se pudo abrir el puerto efímero');
	}
	return { server, port: address.port };
}

/**
 * EN: Closes the gateway, terminates sockets and stops the server.
 * ES: Cierra el gateway, termina sockets y detiene el servidor.
 * @param server EN: Test HTTP server. / ES: Servidor HTTP de prueba.
 * @param sockets EN: Open client sockets. / ES: Sockets cliente abiertos.
 * @param closeGateway EN: Gateway close function. / ES: Función de cierre del gateway.
 * @returns EN: Nothing. / ES: Nada.
 */
async function shutdown(
	server: HttpServer,
	sockets: WebSocket[],
	closeGateway: () => Promise<void>,
): Promise<void> {
	await closeGateway();
	for (const socket of sockets) {
		try {
			socket.terminate();
		} catch {
			continue;
		}
	}
	await new Promise<void>(
		/**
		 * EN: Stops the server and resolves when closed.
		 * ES: Detiene el servidor y resuelve al cerrar.
		 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		(resolve) =>
			server.close(
				/**
				 * EN: Resolves when the server closes.
				 * ES: Resuelve cuando el servidor cierra.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				() => resolve(),
			),
	);
}

/**
 * EN: Sleeps in real time for the given milliseconds.
 * ES: Duerme en tiempo real los milisegundos dados.
 * @param ms EN: Milliseconds to wait. / ES: Milisegundos a esperar.
 * @returns EN: Resolved promise. / ES: Promesa resuelta.
 */
function sleep(ms: number): Promise<void> {
	return new Promise(
		/**
		 * EN: Resolves after the timeout.
		 * ES: Resuelve tras el tiempo de espera.
		 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		(resolve) => setTimeout(resolve, ms),
	);
}

/**
 * EN: Polls a condition until it holds or the timeout expires.
 * ES: Sonda una condición hasta que se cumpla o venza el tiempo.
 * @param condition EN: Condition to poll. / ES: Condición a sondear.
 * @param timeoutMs EN: Milliseconds before failing. / ES: Milisegundos antes de fallar.
 * @returns EN: Resolved promise. / ES: Promesa resuelta.
 */
async function waitFor(
	condition: () => boolean,
	timeoutMs = 3000,
): Promise<void> {
	const start = Date.now();
	while (!condition()) {
		if (Date.now() - start > timeoutMs) {
			throw new Error('La condición no se alcanzó a tiempo');
		}
		await sleep(10);
	}
}

/**
 * EN: Groups the heartbeatTick tests.
 * ES: Agrupa las pruebas de heartbeatTick.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('heartbeatTick', () => {
	/**
	 * EN: Pings live sockets and marks them for the next round.
	 * ES: Hace ping a sockets vivos y los marca para la siguiente ronda.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('pings live sockets and marks them for the next round', () => {
		const socket = { isAlive: true, ping: jest.fn(), terminate: jest.fn() };

		heartbeatTick(new Set([socket]));

		expect(socket.ping).toHaveBeenCalled();
		expect(socket.isAlive).toBe(false);
		expect(socket.terminate).not.toHaveBeenCalled();
	});

	/**
	 * EN: Terminates sockets that missed their pong.
	 * ES: Termina sockets que perdieron su pong.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('terminates sockets that missed their pong', () => {
		const socket = {
			isAlive: false,
			ping: jest.fn(),
			terminate: jest.fn(),
		};

		heartbeatTick(new Set([socket]));

		expect(socket.terminate).toHaveBeenCalled();
		expect(socket.ping).not.toHaveBeenCalled();
	});
});

/**
 * EN: Groups the attachRaceGateway integration tests.
 * ES: Agrupa las pruebas de integración de attachRaceGateway.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('attachRaceGateway', () => {
	let server: HttpServer;
	let port: number;
	let sockets: WebSocket[];
	let closeGateway: () => Promise<void>;
	let store: ReturnType<typeof createRaceStore>;

	/**
	 * EN: Resets auth mocks before each test.
	 * ES: Reinicia los mocks de auth antes de cada prueba.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		jest.clearAllMocks();
		jest.mocked(fetchAuthUser).mockImplementation(
			/**
			 * EN: Resolves RIVAL, GUEST or HOST depending on the token.
			 * ES: Resuelve RIVAL, GUEST u HOST según el token.
			 * @param token EN: Bearer token sent by the client. / ES: Token bearer enviado por el cliente.
			 * @returns EN: Fake auth user. / ES: Usuario autenticado falso.
			 */
			(token: string) =>
				Promise.resolve({
					id:
						token === 'token-rival'
							? RIVAL
							: token === 'token-guest'
								? GUEST
								: HOST,
				} as never),
		);
		sockets = [];
	});

	/**
	 * EN: Tears down server and sockets after each test.
	 * ES: Desmonta servidor y sockets tras cada prueba.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterEach(async () => {
		await shutdown(server, sockets, closeGateway);
	});

	/**
	 * EN: Boots a gateway on an ephemeral port.
	 * ES: Arranca un gateway en un puerto efímero.
	 * @param options EN: Gateway option overrides. / ES: Overrides de opciones del gateway.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	async function boot(options: RaceGatewayOptions = {}): Promise<void> {
		({ server, port } = await listen());
		const gateway = attachRaceGateway(server, {
			authTimeoutMs: 5000,
			heartbeatMs: 60_000,
			sweepIntervalMs: 60_000,
			recordRaceProgress: jest.fn(async () => []),
			...options,
		});
		closeGateway = gateway.close;
		store = gateway.store;
	}

	/**
	 * EN: Connects a socket, authenticates it and confirms with a ping.
	 * ES: Conecta un socket, lo autentica y confirma con un ping.
	 * @param token EN: Bearer token for auth. / ES: Token bearer para auth.
	 * @returns EN: Authenticated client socket. / ES: Socket cliente autenticado.
	 */
	async function authedSocket(token = 'token-host'): Promise<WebSocket> {
		const ws = await connect(port);
		sockets.push(ws);
		// Auth y ping en el mismo tick: la cadena de mensajes garantiza el orden.
		ws.send(JSON.stringify({ t: 'auth', token }));
		ws.send(JSON.stringify({ t: 'ping' }));
		expect(await nextMessage(ws)).toEqual({ t: 'pong' });
		return ws;
	}

	/**
	 * EN: Connects a socket and authenticates it as a guest (no account).
	 * ES: Conecta un socket y lo autentica como invitado (sin cuenta).
	 * @param id EN: Client-generated guest id. / ES: Id de invitado generado por el cliente.
	 * @param name EN: Guest display name. / ES: Nombre visible del invitado.
	 * @returns EN: Authenticated guest socket. / ES: Socket de invitado autenticado.
	 */
	async function guestSocket(
		id: string,
		name: string,
	): Promise<WebSocket> {
		const ws = await connect(port);
		sockets.push(ws);
		ws.send(JSON.stringify({ type: 'auth', guest: { id, name } }));
		ws.send(JSON.stringify({ t: 'ping' }));
		expect(await nextMessage(ws)).toEqual({ t: 'pong' });
		return ws;
	}

	/**
	 * EN: Starts a race between two authenticated sockets via code.
	 * ES: Arranca una carrera entre dos sockets autenticados por código.
	 * @returns EN: Both sockets and the room code. / ES: Los dos sockets y el código de sala.
	 */
	async function startedPair(): Promise<{
		a: WebSocket;
		b: WebSocket;
		code: string;
	}> {
		const a = await authedSocket('token-host');
		const b = await authedSocket('token-rival');
		a.send(JSON.stringify({ t: 'create' }));
		const created = (await nextMessage(a)) as { t: string; code: string };
		expect(created.t).toBe('created');
		b.send(JSON.stringify({ t: 'join', code: created.code }));
		expect(await nextMessage(a)).toEqual({
			t: 'joined',
			code: created.code,
			opponent: expect.objectContaining({ id: RIVAL, guest: false }),
		});
		expect(await nextMessage(a)).toEqual({
			t: 'start',
			code: created.code,
			seed: expect.any(Number),
			you: expect.objectContaining({ id: HOST, guest: false }),
			opponent: expect.objectContaining({ id: RIVAL, guest: false }),
		});
		expect(await nextMessage(b)).toEqual({
			t: 'joined',
			code: created.code,
			opponent: expect.objectContaining({ id: HOST, guest: false }),
		});
		expect(await nextMessage(b)).toEqual({
			t: 'start',
			code: created.code,
			seed: expect.any(Number),
			you: expect.objectContaining({ id: RIVAL, guest: false }),
			opponent: expect.objectContaining({ id: HOST, guest: false }),
		});
		return { a, b, code: created.code };
	}

	/**
	 * EN: Closes when the client never authenticates.
	 * ES: Cierra cuando el cliente nunca se autentica.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('cierra cuando el cliente no se autentica en plazo', async () => {
		await boot({ authTimeoutMs: 150 });
		const ws = await connect(port);
		sockets.push(ws);

		const closed = await nextClose(ws);
		expect(closed.code).toBe(CLOSE_AUTH_REQUIRED);
	});

	/**
	 * EN: Closes on invalid token with an error frame first.
	 * ES: Cierra con token inválido tras un frame de error.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('cierra con token inválido tras un frame de error', async () => {
		await boot();
		jest.mocked(fetchAuthUser).mockRejectedValue(new Error('bad token'));
		const ws = await connect(port);
		sockets.push(ws);
		const error = nextMessage(ws);
		const closed = nextClose(ws);

		ws.send(JSON.stringify({ t: 'auth', token: 'malo' }));

		expect(await error).toEqual({ t: 'error', code: 'unauthorized' });
		expect((await closed).code).toBe(CLOSE_AUTH_REQUIRED);
	});

	/**
	 * EN: Closes when the first frame is not auth.
	 * ES: Cierra cuando el primer frame no es auth.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('cierra cuando el primer frame no es auth', async () => {
		await boot();
		const ws = await connect(port);
		sockets.push(ws);
		const error = nextMessage(ws);
		const closed = nextClose(ws);

		ws.send(JSON.stringify({ t: 'create' }));

		expect(await error).toEqual({ t: 'error', code: 'unauthorized' });
		expect((await closed).code).toBe(CLOSE_AUTH_REQUIRED);
	});

	/**
	 * EN: Accepts both auth frame spellings (t and type).
	 * ES: Acepta las dos grafías del frame de auth (t y type).
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('acepta auth con t y con type', async () => {
		await boot();
		const ws = await connect(port);
		sockets.push(ws);
		ws.send(JSON.stringify({ type: 'auth', token: 'token-rival' }));
		ws.send(JSON.stringify({ t: 'ping' }));

		expect(await nextMessage(ws)).toEqual({ t: 'pong' });
	});

	/**
	 * EN: Processes frames strictly in order after the auth frame.
	 * ES: Procesa los frames en orden estricto tras el frame de auth.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('procesa create llegado en el mismo tick que el auth', async () => {
		await boot();
		const ws = await connect(port);
		sockets.push(ws);

		ws.send(JSON.stringify({ t: 'auth', token: 'token-host' }));
		ws.send(JSON.stringify({ t: 'create' }));

		const created = (await nextMessage(ws)) as { t: string; code: string };
		expect(created).toEqual({
			t: 'created',
			code: expect.stringMatching(/^[A-Z0-9]{6}$/),
		});
	});

	/**
	 * EN: A second create replaces the stale own lobby (no error).
	 * ES: Un segundo create sustituye el lobby propio vacío (sin error).
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('un segundo create sustituye su lobby vacío sin error', async () => {
		await boot();
		const ws = await authedSocket();

		ws.send(JSON.stringify({ t: 'create' }));
		expect(await nextMessage(ws)).toEqual(
			expect.objectContaining({ t: 'created' }),
		);

		const created = nextMessage(ws);
		ws.send(JSON.stringify({ t: 'create' }));
		expect(await created).toEqual({
			t: 'created',
			code: expect.any(String),
		});
		expect(store.roomOf(HOST)?.status).toBe('lobby');
	});

	/**
	 * EN: Answers invalid-code and room-not-found on join.
	 * ES: Responde invalid-code y room-not-found al join.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('responde los errores de join', async () => {
		await boot();
		const ws = await authedSocket();

		ws.send(JSON.stringify({ t: 'join', code: 'xx' }));
		expect(await nextMessage(ws)).toEqual({
			t: 'error',
			code: 'invalid-code',
		});

		ws.send(JSON.stringify({ t: 'join', code: 'ZZZZ99' }));
		expect(await nextMessage(ws)).toEqual({
			t: 'error',
			code: 'room-not-found',
		});
	});

	/**
	 * EN: Answers room-full when a third player joins a racing room.
	 * ES: Responde room-full cuando un tercero entra a una sala en carrera.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('join a sala llena responde room-full', async () => {
		await boot();
		const { code } = await startedPair();
		const guest = await authedSocket('token-guest');

		guest.send(JSON.stringify({ t: 'join', code }));
		expect(await nextMessage(guest)).toEqual({
			t: 'error',
			code: 'room-full',
		});
	});

	/**
	 * EN: The queue answers queued and starts the race when paired.
	 * ES: La cola responde queued y arranca la carrera al emparejar.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('la cola responde queued y arranca al emparejar', async () => {
		await boot();
		const a = await authedSocket('token-host');
		const b = await authedSocket('token-rival');

		const aQueued = nextMessage(a);
		a.send(JSON.stringify({ t: 'queue' }));
		expect(await aQueued).toEqual({ t: 'queued' });

		const aStart = nextMessage(a);
		const bQueued = nextMessage(b);
		b.send(JSON.stringify({ t: 'queue' }));
		expect(await bQueued).toEqual({ t: 'queued' });
		expect(await nextMessage(b)).toEqual({
			t: 'start',
			code: expect.any(String),
			seed: expect.any(Number),
			you: expect.objectContaining({ id: RIVAL, guest: false }),
			opponent: expect.objectContaining({ id: HOST, guest: false }),
		});
		expect(await aStart).toEqual({
			t: 'start',
			code: expect.any(String),
			seed: expect.any(Number),
			you: expect.objectContaining({ id: HOST, guest: false }),
			opponent: expect.objectContaining({ id: RIVAL, guest: false }),
		});
	});

	/**
	 * EN: Relays progress to the rival with a ~250ms throttle.
	 * ES: Relaya el progress al rival con throttle de ~250 ms.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('relaya progress al rival con throttle de250 ms', async () => {
		await boot();
		const { a, b } = await startedPair();
		const frames: unknown[] = [];
		b.on(
			'message',
			/**
			 * EN: Collects every frame arriving to the rival.
			 * ES: Recoge cada frame que llega al rival.
			 * @param data EN: Raw message payload. / ES: Contenido crudo del mensaje.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(data) => {
				const text = Buffer.isBuffer(data)
					? data.toString('utf-8')
					: Buffer.from(data as ArrayBuffer).toString('utf-8');
				frames.push(JSON.parse(text));
			},
		);
		const progress = (landings: number): string =>
			JSON.stringify({
				t: 'progress',
				landings,
				x: landings + 0.5,
				y: -landings,
				state: 'VOLANDO',
			});

		a.send(progress(1));
		await waitFor(() => frames.length === 1);
		expect(frames[0]).toEqual({
			t: 'rival',
			// Aterrizajes autoritativos: el cliente reclamó 1 sin landed.
			landings: 0,
			x: 1.5,
			y: -1,
			state: 'VOLANDO',
			playerId: HOST,
		});

		a.send(progress(2));
		await sleep(120);
		expect(frames).toHaveLength(1);

		await sleep(200);
		a.send(progress(3));
		await waitFor(() => frames.length === 2);
		expect(frames[1]).toEqual({
			t: 'rival',
			landings: 0,
			x: 3.5,
			y: -3,
			state: 'VOLANDO',
			playerId: HOST,
		});
	});

	/**
	 * EN: Progress outside a racing room answers not-in-room.
	 * ES: Progress fuera de una carrera responde not-in-room.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('progress sin carrera responde not-in-room', async () => {
		await boot();
		const ws = await authedSocket();

		ws.send(
			JSON.stringify({
				t: 'progress',
				landings: 0,
				x: 0,
				y: 0,
				state: 'VOLANDO',
			}),
		);
		expect(await nextMessage(ws)).toEqual({
			t: 'error',
			code: 'not-in-room',
		});
	});

	/**
	 * EN: A double crash draws, ends both sides and closes the room.
	 * ES: Un doble crash empata, termina a ambos y cierra la sala.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('crash doble empata y cierra la sala', async () => {
		await boot();
		const { a, b } = await startedPair();
		const aEnded = nextMessage(a);
		const bEnded = nextMessage(b);

		a.send(JSON.stringify({ t: 'crash' }));
		b.send(JSON.stringify({ t: 'crash' }));

		expect(await aEnded).toEqual({
			t: 'ended',
			result: 'draw',
			reason: 'both-crashed',
			unlocked: [],
		});
		expect(await bEnded).toEqual({
			t: 'ended',
			result: 'draw',
			reason: 'both-crashed',
			unlocked: [],
		});
		expect(store.roomOf(HOST)).toBeNull();

		const error = nextMessage(a);
		a.send(
			JSON.stringify({
				t: 'progress',
				landings: 0,
				x: 0,
				y: 0,
				state: 'VOLANDO',
			}),
		);
		expect(await error).toEqual({ t: 'error', code: 'not-in-room' });
	});

	/**
	 * EN: The rival's landing after my crash wins with landed-well.
	 * ES: El aterrizaje rival tras mi crash gana con landed-well.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el aterrizaje rival tras mi crash gana la carrera', async () => {
		await boot();
		const { a, b } = await startedPair();
		const aEnded = nextMessage(a);
		const bEnded = nextMessage(b);

		a.send(JSON.stringify({ t: 'crash' }));
		b.send(JSON.stringify({ t: 'landed' }));

		expect(await bEnded).toEqual({
			t: 'ended',
			result: 'win',
			reason: 'landed-well',
			unlocked: [],
		});
		expect(await aEnded).toEqual({
			t: 'ended',
			result: 'lose',
			reason: 'landed-well',
			unlocked: [],
		});
	});

	/**
	 * EN: A socket closing mid-race sends ended to the rival.
	 * ES: Un socket que se cierra en carrera envía ended al rival.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('la desconexión durante la carrera envía ended al rival', async () => {
		await boot();
		const { a, b } = await startedPair();
		const bEnded = nextMessage(b);

		a.close();

		expect(await bEnded).toEqual({
			t: 'ended',
			result: 'draw',
			reason: 'disconnect',
			unlocked: [],
		});
	});

	/**
	 * EN: Answers bad-frame to garbage and keeps the connection.
	 * ES: Responde bad-frame a basura y mantiene la conexión.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('responde bad-frame a basura y mantiene la conexión', async () => {
		await boot();
		const ws = await authedSocket();

		ws.send('esto no es json{{{');
		expect(await nextMessage(ws)).toEqual({ t: 'error', code: 'bad-frame' });

		ws.send(JSON.stringify({ t: 'ping', extra: 1 }));
		expect(await nextMessage(ws)).toEqual({ t: 'error', code: 'bad-frame' });

		// Un frame binario (Buffer) también se procesa.
		ws.send(Buffer.from(JSON.stringify({ t: 'ping' })));
		expect(await nextMessage(ws)).toEqual({ t: 'pong' });
		expect(ws.readyState).toBe(WebSocket.OPEN);
	});

	/**
	 * EN: Answers bad-frame to a non-JSON first frame, then accepts auth.
	 * ES: Responde bad-frame a un primer frame que no es JSON y luego acepta auth.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('responde bad-frame a un primer frame que no es JSON', async () => {
		await boot();
		const ws = await connect(port);
		sockets.push(ws);

		ws.send('garbage');
		expect(await nextMessage(ws)).toEqual({ t: 'error', code: 'bad-frame' });

		ws.send(JSON.stringify({ t: 'auth', token: 'token-host' }));
		ws.send(JSON.stringify({ t: 'ping' }));
		expect(await nextMessage(ws)).toEqual({ t: 'pong' });
	});

	/**
	 * EN: The sweep broadcasts ended when a player goes inactive.
	 * ES: El barrido difunde ended cuando un jugador se inactiva.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el barrido de inactividad envía ended a ambos', async () => {
		const clock = { t: Date.now() };
		await boot({
			store: createRaceStore({ now: () => clock.t }),
			sweepIntervalMs: 30,
		});
		const { a, b } = await startedPair();
		const aGo = nextMessage(a);
		const bGo = nextMessage(b);
		a.send(JSON.stringify({ t: 'ready' }));
		b.send(JSON.stringify({ t: 'ready' }));
		expect(await aGo).toEqual({ t: 'go' });
		expect(await bGo).toEqual({ t: 'go' });
		const aEnded = nextMessage(a);
		const bEnded = nextMessage(b);

		clock.t += 11_000;

		expect(await aEnded).toEqual({
			t: 'ended',
			result: 'draw',
			reason: 'disconnect',
			unlocked: [],
		});
		expect(await bEnded).toEqual({
			t: 'ended',
			result: 'draw',
			reason: 'disconnect',
			unlocked: [],
		});
	});

	/**
	 * EN: Keeps connections alive across heartbeats.
	 * ES: Mantiene conexiones vivas a través de latidos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('mantiene la conexión viva a través de los latidos', async () => {
		await boot({ heartbeatMs: 40 });
		const ws = await authedSocket();

		await sleep(150);
		expect(ws.readyState).toBe(WebSocket.OPEN);
	});

	/**
	 * EN: Closing an extra tab of the same user keeps the race alive.
	 * ES: Cerrar una pestaña extra del mismo usuario mantiene la carrera.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('cerrar una pestaña extra no termina la carrera', async () => {
		await boot();
		const first = await authedSocket('token-host');
		const second = await authedSocket('token-host');
		first.send(JSON.stringify({ t: 'create' }));
		expect(await nextMessage(first)).toEqual(
			expect.objectContaining({ t: 'created' }),
		);

		const closed = nextClose(second);
		second.close();
		await closed;

		expect(store.roomOf(HOST)).toEqual(
			expect.objectContaining({ status: 'lobby' }),
		);
	});

	/**
	 * EN: The gateway close function shuts clients down with 1001.
	 * ES: La función de cierre del gateway baja a los clientes con1001.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('close() cierra los clientes con1001', async () => {
		await boot();
		const ws = await authedSocket();
		const closed = nextClose(ws);

		await closeGateway();

		expect((await closed).code).toBe(1001);
	});

	/**
	 * EN: Two guests (no account) are paired by the random queue into
	 * a server-created session, with their display names on the wire.
	 * ES: Dos invitados (sin cuenta) se emparejan por la cola aleatoria
	 * en una sesión creada por el servidor, con sus nombres en los frames.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('dos invitados sin cuenta se emparejan en aleatorio', async () => {
		await boot();
		const a = await guestSocket('guest-a-12345678', 'Ada');
		const b = await guestSocket('guest-b-12345678', 'Berto');

		a.send(JSON.stringify({ t: 'queue' }));
		expect(await nextMessage(a)).toEqual({ t: 'queued' });

		const aStart = nextMessage(a);
		b.send(JSON.stringify({ t: 'queue' }));
		expect(await nextMessage(b)).toEqual({ t: 'queued' });
		expect(await nextMessage(b)).toEqual({
			t: 'start',
			code: expect.any(String),
			seed: expect.any(Number),
			you: expect.objectContaining({
				id: 'guest:guest-b-12345678',
				name: 'Berto',
				guest: true,
			}),
			opponent: expect.objectContaining({
				id: 'guest:guest-a-12345678',
				name: 'Ada',
				guest: true,
			}),
		});
		expect(await aStart).toEqual({
			t: 'start',
			code: expect.any(String),
			seed: expect.any(Number),
			you: expect.objectContaining({
				id: 'guest:guest-a-12345678',
				name: 'Ada',
				guest: true,
			}),
			opponent: expect.objectContaining({
				id: 'guest:guest-b-12345678',
				name: 'Berto',
				guest: true,
			}),
		});
	});

	/**
	 * EN: A registered winner receives the race unlocks in `ended`.
	 * ES: Un ganador registrado recibe lo desbloqueado en `ended`.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('la victoria de un registrado lleva los logros desbloqueados', async () => {
		const recorder = jest.fn(
			async (
				userId: string,
				deltas: Partial<Record<string, number>>,
			) =>
				deltas.raceWins === 1
					? [
							{
								code: 'ACH-011',
								tier: 1,
								title: 'Cabeza a cabeza',
							},
						]
					: [],
		);
		await boot({ recordRaceProgress: recorder });
		const { a, b } = await startedPair();
		const aEnded = nextMessage(a);
		const bEnded = nextMessage(b);

		a.send(JSON.stringify({ t: 'crash' }));
		b.send(JSON.stringify({ t: 'landed' }));

		expect(await bEnded).toEqual({
			t: 'ended',
			result: 'win',
			reason: 'landed-well',
			unlocked: [
				{ code: 'ACH-011', tier: 1, title: 'Cabeza a cabeza' },
			],
		});
		expect(await aEnded).toEqual({
			t: 'ended',
			result: 'lose',
			reason: 'landed-well',
			unlocked: [],
		});
		expect(recorder).toHaveBeenCalledWith(
			HOST,
			expect.objectContaining({ racePlayed: 1, raceWins: 0 }),
		);
		expect(recorder).toHaveBeenCalledWith(
			RIVAL,
			expect.objectContaining({
				racePlayed: 1,
				raceWins: 1,
				raceCleanLandings: 1,
			}),
		);
	});

	/**
	 * EN: A spectator receives start, rival relays and a neutral ended.
	 * ES: Un espectador recibe start, relays del rival y un ended neutro.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('un espectador recibe la carrera sin ocupar plaza', async () => {
		await boot();
		const { a, b, code } = await startedPair();
		const spectator = await authedSocket('token-guest');

		const specStart = nextMessage(spectator);
		spectator.send(JSON.stringify({ t: 'spectate', code }));
		expect(await specStart).toEqual(
			expect.objectContaining({ t: 'start', seed: expect.any(Number) }),
		);

		const specRival = nextMessage(spectator);
		a.send(
			JSON.stringify({
				t: 'progress',
				landings: 0,
				x: 3,
				y: 4,
				state: 'flying',
			}),
		);
		expect(await specRival).toEqual(
			expect.objectContaining({ t: 'rival', x: 3, y: 4 }),
		);

		const specEnded = nextMessage(spectator);
		a.send(JSON.stringify({ t: 'crash' }));
		b.send(JSON.stringify({ t: 'landed' }));
		expect(await specEnded).toEqual(
			expect.objectContaining({ t: 'ended', result: 'draw' }),
		);
	});

	/**
	 * EN: A second live guest auth with the same id is rejected (the id
	 * rides in `start` frames, so impersonation must not be possible).
	 * ES: Una segunda auth invitada viva con el mismo id se rechaza (el
	 * id viaja en los frames `start`: nada de suplantación).
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rechaza una segunda sesión invitada viva con el mismo id', async () => {
		await boot();
		await guestSocket('guest-dup-12345678', 'Uno');

		const ws = await connect(port);
		sockets.push(ws);
		const error = nextMessage(ws);
		ws.send(
			JSON.stringify({
				t: 'auth',
				guest: { id: 'guest-dup-12345678', name: 'Dos' },
			}),
		);
		expect(await error).toEqual({ t: 'error', code: 'unauthorized' });
	});

	/**
	 * EN: After the race ends, the spectator socket is free to queue
	 * for its own race on the same connection.
	 * ES: Tras el fin, el socket espectador queda libre para encolar
	 * su propia carrera en la misma conexión.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el espectador queda liberado tras el ended y puede encolar', async () => {
		await boot();
		const { a, b, code } = await startedPair();
		const spectator = await authedSocket('token-guest');

		const specStart = nextMessage(spectator);
		spectator.send(JSON.stringify({ t: 'spectate', code }));
		expect(await specStart).toEqual(
			expect.objectContaining({ t: 'start', code }),
		);

		const specEnded = nextMessage(spectator);
		a.send(JSON.stringify({ t: 'crash' }));
		b.send(JSON.stringify({ t: 'landed' }));
		expect(await specEnded).toEqual(
			expect.objectContaining({ t: 'ended', result: 'draw' }),
		);

		const queuedFrame = nextMessage(spectator);
		spectator.send(JSON.stringify({ t: 'queue' }));
		expect(await queuedFrame).toEqual({ t: 'queued' });
	});

	/**
	 * EN: Human thrust and tilt ride along the rival relay so the rival
	 * ship deploys its turbo and banks exactly like its pilot.
	 * ES: El turbo y la inclinación humanos viajan en el relay al rival
	 * para que su nave despliegue la turbina y se incline como su piloto.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('el relay lleva thrust y angle del rival humano', async () => {
		await boot();
		const { a, b } = await startedPair();
		const rival = nextMessage(b);
		a.send(
			JSON.stringify({
				t: 'progress',
				landings: 0,
				x: 2,
				y: 3,
				state: 'flying',
				thrust: true,
				angle: -18,
			}),
		);
		expect(await rival).toEqual({
			t: 'rival',
			landings: 0,
			x: 2,
			y: 3,
			state: 'flying',
			playerId: HOST,
			thrust: true,
			angle: -18,
		});
	});

	/**
	 * EN: A registered pilot's display name/avatar from auth metadata
	 * ride in playerInfo (not a generic PILOT for every account).
	 * ES: Nombre/avatar del piloto con cuenta (de los metadatos de
	 * auth) viajan en playerInfo (no un PILOT genérico para todos).
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('playerInfo lleva nombre y avatar de la cuenta', async () => {
		jest.mocked(fetchAuthUser).mockImplementation(
			/**
			 * EN: Resolves HOST with profile metadata, RIVAL without.
			 * ES: Resuelve HOST con metadatos de perfil y RIVAL sin ellos.
			 * @param token EN: Bearer token. / ES: Token.
			 * @returns EN: Fake user. / ES: Usuario falso.
			 */
			(token: string) =>
				Promise.resolve(
					token === 'token-rival'
						? ({ id: RIVAL } as never)
						: ({
								id: HOST,
								user_metadata: {
									full_name: 'Ada Pilot',
									avatar_url: 'https://img.example/a.png',
								},
							} as never),
				),
		);
		await boot();
		const a = await authedSocket('token-host');
		const b = await authedSocket('token-rival');

		a.send(JSON.stringify({ t: 'create' }));
		const created = (await nextMessage(a)) as { code: string };
		const joined = nextMessage(b);
		b.send(JSON.stringify({ t: 'join', code: created.code }));
		expect(await joined).toEqual({
			t: 'joined',
			code: created.code,
			opponent: {
				id: HOST,
				name: 'Ada Pilot',
				guest: false,
				avatarUrl: 'https://img.example/a.png',
			},
		});
	});

	/**
	 * EN: Explicit leave frees the queue/lobby seat immediately, so
	 * queue → exit → friends (create) works even if presence reconnects.
	 * ES: El leave explícito libera la plaza de cola/lobby al momento,
	 * así que cola → salir → amigos (crear) funciona aunque la
	 * presencia reconecte.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('leave libera la cola y el lobby para crear otra sala', async () => {
		await boot();
		const ws = await authedSocket();

		const queuedFrame = nextMessage(ws);
		ws.send(JSON.stringify({ t: 'queue' }));
		expect(await queuedFrame).toEqual({ t: 'queued' });

		ws.send(JSON.stringify({ t: 'leave' }));
		const createdFrame = nextMessage(ws);
		ws.send(JSON.stringify({ t: 'create' }));
		expect(await createdFrame).toEqual({
			t: 'created',
			code: expect.any(String),
		});
		expect(store.queuedUsers()).toEqual([]);
		expect(store.roomOf(HOST)?.status).toBe('lobby');

		ws.send(JSON.stringify({ t: 'leave' }));
		const created2 = nextMessage(ws);
		ws.send(JSON.stringify({ t: 'create' }));
		expect(await created2).toEqual({
			t: 'created',
			code: expect.any(String),
		});
	});

	/**
	 * EN: A spectator leaving frees its socket to queue afterwards.
	 * ES: Un espectador que sale libera su socket para encolar después.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('leave de espectador libera el socket para encolar', async () => {
		await boot();
		const { code } = await startedPair();
		const spectator = await authedSocket('token-guest');

		const specStart = nextMessage(spectator);
		spectator.send(JSON.stringify({ t: 'spectate', code }));
		expect(await specStart).toEqual(
			expect.objectContaining({ t: 'start', code }),
		);

		spectator.send(JSON.stringify({ t: 'leave' }));
		const queuedFrame = nextMessage(spectator);
		spectator.send(JSON.stringify({ t: 'queue' }));
		expect(await queuedFrame).toEqual({ t: 'queued' });
	});

	/**
	 * EN: Rematch flow over the wire: first ask notifies the rival,
	 * their ask starts a fresh race for both.
	 * ES: Revancha por el cable: la primera petición avisa al rival
	 * y la suya arranca una carrera nueva para los dos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('la revancha avisa al rival y arranca la siguiente carrera', async () => {
		await boot();
		const { a, b } = await startedPair();

		const aEnded = nextMessage(a);
		const bEnded = nextMessage(b);
		a.send(JSON.stringify({ t: 'crash' }));
		b.send(JSON.stringify({ t: 'crash' }));
		expect(await aEnded).toEqual(expect.objectContaining({ t: 'ended' }));
		expect(await bEnded).toEqual(expect.objectContaining({ t: 'ended' }));

		const bOffer = nextMessage(b);
		a.send(JSON.stringify({ t: 'rematch' }));
		expect(await bOffer).toEqual({
			t: 'rematch-offer',
			opponent: expect.objectContaining({ id: HOST }),
		});

		const aStart = nextMessage(a);
		const bStart = nextMessage(b);
		b.send(JSON.stringify({ t: 'rematch' }));
		expect(await aStart).toEqual(
			expect.objectContaining({ t: 'start', code: expect.any(String) }),
		);
		expect(await bStart).toEqual(
			expect.objectContaining({ t: 'start', code: expect.any(String) }),
		);
	});

	/**
	 * EN: Proximity to the rival counts a hit for the mover (ACH-006/007).
	 * ES: La proximidad al rival cuenta un golpe para quien se mueve (ACH-006/007).
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('acercarse al rival cuenta un contacto en los logros', async () => {
		const recorder = jest.fn(async () => []);
		await boot({ recordRaceProgress: recorder });
		const { a, b } = await startedPair();

		const bRival = nextMessage(b);
		a.send(
			JSON.stringify({
				t: 'progress',
				landings: 0,
				x: 0,
				y: 0,
				state: 'flying',
			}),
		);
		await bRival;

		b.send(
			JSON.stringify({
				t: 'progress',
				landings: 0,
				x: 1,
				y: 0,
				state: 'flying',
			}),
		);
		// Dejar pasar el frame para que el servidor lo procese.
		await nextMessage(a).catch(() => undefined);

		const aEnded = nextMessage(a);
		const bEnded = nextMessage(b);
		a.send(JSON.stringify({ t: 'crash' }));
		b.send(JSON.stringify({ t: 'landed' }));
		await aEnded;
		await bEnded;

		expect(recorder).toHaveBeenCalledWith(
			RIVAL,
			expect.objectContaining({ raceWins: 1, raceHits: 1 }),
		);
	});

	/**
	 * EN: A malformed guest identity is rejected like a bad token.
	 * ES: Una identidad de invitado mal formada se rechaza como un token malo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('una identidad de invitado inválida se rechaza', async () => {
		await boot();
		const ws = await connect(port);
		sockets.push(ws);
		const closed = nextClose(ws);
		ws.send(
			JSON.stringify({
				type: 'auth',
				guest: { id: 'bad id!', name: 'Ada' },
			}),
		);
		expect(await nextMessage(ws)).toEqual({
			t: 'error',
			code: 'unauthorized',
		});
		expect((await closed).code).toBe(CLOSE_AUTH_REQUIRED);
	});
});

describe('coexistencia con el gateway de chat (regresión)', () => {
	/**
	 * EN: Both gateways must accept their own upgrades on one HTTP
	 * server. With `server`, `ws` handles every upgrade and aborts
	 * with 400 the ones that are not its path — so chat and race broke
	 * each other (400 on race, "Invalid frame header" on chat) and
	 * single-gateway tests never saw it.
	 * ES: Los dos gateways deben aceptar su upgrade en un mismo
	 * servidor HTTP. Con `server`, `ws` atiende todos los upgrades y
	 * aborta con 400 los que no son de su path — chat y race se
	 * rompían el uno al otro (400 en race, "Invalid frame header" en
	 * chat) y los tests de un solo gateway no lo veían.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('los dos gateways aceptan su upgrade en el mismo servidor', async () => {
		const server = createServer();
		const race = attachRaceGateway(server);
		const chat = attachChatGateway(server);
		await new Promise<void>((resolve) => server.listen(0, resolve));
		const port = (server.address() as AddressInfo).port;

		const open = (path: string): Promise<WebSocket> =>
			new Promise((resolve, reject) => {
				const ws = new WebSocket(`ws://localhost:${port}${path}`);
				ws.once('open', () => resolve(ws));
				ws.once('error', reject);
			});

		const [chatWs, raceWs] = await Promise.all([
			open('/api/chat'),
			open('/api/race'),
		]);

		/* El abort del otro gateway llegaría en el mismo tick: si
		   tras un ciclo de esperas siguen OPEN, nadie los ha
		   abortado. */
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(chatWs.readyState).toBe(WebSocket.OPEN);
		expect(raceWs.readyState).toBe(WebSocket.OPEN);

		chatWs.close();
		raceWs.close();
		chat.close();
		race.close();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});
});
