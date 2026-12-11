import type { Server as HttpServer } from 'node:http';
import { createServer } from 'node:http';
import { WebSocket } from 'ws';
import { fetchAuthUser } from '../auth/auth.service';
import { findBetween } from '../friends/friendships.repository';
import { isGroupMember, listMembers } from '../groups/groups.repository';
import { saveGroupMessage, saveMessage } from './chat.repository';
import {
	attachChatGateway,
	broadcastGroupDeleted,
	broadcastMemberAdded,
	broadcastMemberRemoved,
	createConnectionRegistry,
	heartbeatTick,
	sendError,
	CLOSE_AUTH_REQUIRED,
	type ConnectionRegistry,
} from './chat.gateway';
import {
	publishGroupDeleted,
	publishMemberAdded,
	publishMemberRemoved,
} from './chat.events';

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
jest.mock(
	'../friends/friendships.repository',
	/**
	 * EN: Stubs the friendships repository.
	 * ES: Sustituye el repositorio de amistades.
	 * @returns EN: Mocked repository functions. / ES: Funciones de repositorio simuladas.
	 */
	() => ({
		findBetween: jest.fn(),
		toFriendship: jest.fn(),
		mapFriendshipError: jest.fn(),
	}),
);
jest.mock(
	'../supabase/supabase.client',
	/**
	 * EN: Stubs the Supabase client factories.
	 * ES: Sustituye las factorías del cliente Supabase.
	 * @returns EN: Mocked client factories. / ES: Factorías simuladas del cliente.
	 */
	() => ({
		getSupabaseClient: jest.fn(),
		getSupabaseAdminClient: jest.fn(),
		resetSupabaseClient: jest.fn(),
		pingSupabase: jest.fn(),
	}),
);
jest.mock(
	'../database/client',
	/**
	 * EN: Stubs the user and admin database runners.
	 * ES: Sustituye los ejecutores de base de datos de usuario y admin.
	 * @returns EN: Mocked database runners. / ES: Ejecutores de base de datos simulados.
	 */
	() => ({
		withUserDb: jest.fn(
			/**
			 * EN: Runs the callback with a fake user database.
			 * ES: Ejecuta el callback con una base de datos falsa.
			 * @param _userId EN: Ignored user id. / ES: Identificador de usuario ignorado.
			 * @param fn EN: Callback receiving the fake database. / ES: Función que recibe la base falsa.
			 * @returns EN: Callback result. / ES: Resultado del callback.
			 */
			(_userId: string, fn: (db: unknown) => Promise<unknown>) => fn({}),
		),
		withAdminDb: jest.fn(
			/**
			 * EN: Runs the callback with a fake admin database.
			 * ES: Ejecuta el callback con una base de datos admin falsa.
			 * @param fn EN: Callback receiving the fake database. / ES: Función que recibe la base falsa.
			 * @returns EN: Callback result. / ES: Resultado del callback.
			 */
			(fn: (db: unknown) => Promise<unknown>) => fn({}),
		),
	}),
);
jest.mock(
	'./chat.repository',
	/**
	 * EN: Stubs the chat repository functions.
	 * ES: Sustituye las funciones del repositorio de chat.
	 * @returns EN: Mocked repository functions. / ES: Funciones de repositorio simuladas.
	 */
	() => ({
		saveMessage: jest.fn(),
		saveGroupMessage: jest.fn(),
		listMessages: jest.fn(),
		latestMessage: jest.fn(),
		mapChatError: jest.fn(),
		toChatMessage: jest.fn(),
	}),
);
jest.mock(
	'../groups/groups.repository',
	/**
	 * EN: Stubs the group membership checks.
	 * ES: Sustituye las comprobaciones de pertenencia a grupos.
	 * @returns EN: Mocked groups repository. / ES: Repositorio de grupos simulado.
	 */
	() => ({
		isGroupMember: jest.fn(),
		listMembers: jest.fn(),
	}),
);

jest.mock(
	'../common/logger',
	/**
	 * EN: Stubs the shared logger.
	 * ES: Sustituye el logger compartido.
	 * @returns EN: Mocked logger levels. / ES: Niveles de log simulados.
	 */
	() => ({
		logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
	}),
);

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';

const acceptedRow = {
	requester_id: ME,
	addressee_id: THEM,
	status: 'accepted',
	created_at: '2024-01-01T00:00:00.000Z',
};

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
			const ws = new WebSocket(`ws://localhost:${port}/api/chat`);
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
 * EN: Waits for the next message of a socket as parsed JSON.
 * ES: Espera el siguiente mensaje de un socket como JSON.
 * @param ws EN: Socket to listen on. / ES: Socket a escuchar.
 * @returns EN: Parsed message payload. / ES: Contenido del mensaje interpretado.
 */
function nextMessage(ws: WebSocket): Promise<unknown> {
	return new Promise(
		/**
		 * EN: Waits for one message and resolves with its parsed JSON.
		 * ES: Espera un mensaje y resuelve con su JSON.
		 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		(resolve) => {
			ws.once(
				'message',
				/**
				 * EN: Parses one message payload as JSON.
				 * ES: Interpreta un contenido de mensaje como JSON.
				 * @param data EN: Raw message payload. / ES: Contenido crudo del mensaje.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				(data) => {
					const text = Buffer.isBuffer(data)
						? data.toString('utf-8')
						: Buffer.from(data as ArrayBuffer).toString('utf-8');
					resolve(JSON.parse(text));
				},
			);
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
	closeGateway: () => void,
): Promise<void> {
	closeGateway();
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
 * EN: Groups the connection registry tests.
 * ES: Agrupa las pruebas del registro de conexiones.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('createConnectionRegistry', () => {
	/**
	 * EN: Tracks sockets per user and cleans empty sets.
	 * ES: Registra sockets por usuario y limpia conjuntos vacíos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('tracks sockets per user and cleans empty sets', () => {
		const registry = createConnectionRegistry();
		const a = {} as WebSocket;
		const b = {} as WebSocket;

		expect(registry.count()).toBe(0);
		expect(registry.get('ghost')).toEqual(new Set());

		registry.add(ME, a);
		registry.add(ME, b);
		registry.add(THEM, a);
		expect(registry.count()).toBe(3);
		expect(registry.get(ME)).toEqual(new Set([a, b]));

		registry.remove(ME, a);
		expect(registry.get(ME)).toEqual(new Set([b]));

		registry.remove(ME, b);
		expect(registry.get(ME)).toEqual(new Set());
		expect(registry.count()).toBe(1);

		registry.remove('ghost', a);
		expect(registry.count()).toBe(1);
	});

	/**
	 * EN: Lists online user ids without duplicates.
	 * ES: Lista ids en línea sin duplicados.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('lists online user ids without duplicates', () => {
		const registry = createConnectionRegistry();
		const a = {} as WebSocket;
		const b = {} as WebSocket;

		expect(registry.ids()).toEqual([]);

		registry.add(ME, a);
		registry.add(ME, b);
		registry.add(THEM, a);
		expect(registry.ids().sort()).toEqual([ME, THEM].sort());

		registry.remove(ME, a);
		registry.remove(ME, b);
		expect(registry.ids()).toEqual([THEM]);
	});
});

/**
 * EN: Groups the heartbeatTick tests.
 * ES: Agrupa las pruebas de heartbeatTick.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('heartbeatTick', () => {
	/**
	 * EN: Builds a fake socket with controllable liveness.
	 * ES: Construye un socket falso con vida controlable.
	 * @param alive EN: Initial liveness flag. / ES: Bandera inicial de vida.
	 * @returns EN: Fake socket with jest mocks. / ES: Socket falso con mocks de jest.
	 */
	function fakeSocket(alive?: boolean) {
		return {
			isAlive: alive,
			ping: jest.fn(),
			terminate: jest.fn(),
		};
	}

	/**
	 * EN: Pings live sockets and marks them for the next round.
	 * ES: Hace ping a sockets vivos y los marca para la siguiente ronda.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('pings live sockets and marks them for the next round', () => {
		const socket = fakeSocket(true);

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
		const socket = fakeSocket(false);

		heartbeatTick(new Set([socket]));

		expect(socket.terminate).toHaveBeenCalled();
		expect(socket.ping).not.toHaveBeenCalled();
	});
});

/**
 * EN: Groups the sendError tests.
 * ES: Agrupa las pruebas de sendError.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('sendError', () => {
	/**
	 * EN: Sends the error frame on open sockets.
	 * ES: Envía el frame de error en sockets abiertos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('sends the error frame on open sockets', () => {
		const socket = {
			readyState: WebSocket.OPEN,
			send: jest.fn(),
		} as unknown as WebSocket;

		sendError(socket, 'BAD_FRAME');

		expect(socket.send).toHaveBeenCalledWith(
			JSON.stringify({ type: 'error', code: 'BAD_FRAME' }),
		);
	});

	/**
	 * EN: Stays silent on closed sockets.
	 * ES: Permanece en silencio en sockets cerrados.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('stays silent on closed sockets', () => {
		const socket = {
			readyState: WebSocket.CLOSED,
			send: jest.fn(),
		} as unknown as WebSocket;

		sendError(socket, 'BAD_FRAME');

		expect(socket.send).not.toHaveBeenCalled();
	});
});

/**
 * EN: Groups the broadcastGroupDeleted tests.
 * ES: Agrupa las pruebas de broadcastGroupDeleted.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('broadcastGroupDeleted', () => {
	/**
	 * EN: Sends the frame to open member sockets.
	 * ES: Envía el frame a los sockets abiertos de los miembros.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('envía el frame a los sockets abiertos de los miembros', () => {
		const registry = createConnectionRegistry();
		const open = {
			readyState: WebSocket.OPEN,
			send: jest.fn(),
		} as unknown as WebSocket;
		const closed = {
			readyState: WebSocket.CLOSED,
			send: jest.fn(),
		} as unknown as WebSocket;
		registry.add(ME, open);
		registry.add(THEM, closed);

		broadcastGroupDeleted(registry, {
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			memberIds: [ME, THEM, '33333333-3333-4333-8333-333333333333'],
		});

		expect(open.send).toHaveBeenCalledWith(
			JSON.stringify({
				type: 'group_deleted',
				groupId: '44444444-4444-4444-8444-444444444444',
				name: 'Equipo',
			}),
		);
		expect(closed.send).not.toHaveBeenCalled();
	});
});

/**
 * EN: Groups the broadcastMemberAdded tests.
 * ES: Agrupa las pruebas de broadcastMemberAdded.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('broadcastMemberAdded', () => {
	/**
	 * EN: Sends the frame to open member sockets.
	 * ES: Envía el frame a los sockets abiertos de los miembros.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('envía el frame a los sockets abiertos de los miembros', () => {
		const registry = createConnectionRegistry();
		const open = {
			readyState: WebSocket.OPEN,
			send: jest.fn(),
		} as unknown as WebSocket;
		const closed = {
			readyState: WebSocket.CLOSED,
			send: jest.fn(),
		} as unknown as WebSocket;
		registry.add(ME, open);
		registry.add(THEM, closed);

		broadcastMemberAdded(registry, {
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			userId: THEM,
			addedBy: ME,
			memberIds: [ME, THEM],
		});

		expect(open.send).toHaveBeenCalledWith(
			JSON.stringify({
				type: 'member_added',
				groupId: '44444444-4444-4444-8444-444444444444',
				name: 'Equipo',
				userId: THEM,
				addedBy: ME,
			}),
		);
		expect(closed.send).not.toHaveBeenCalled();
	});
});

/**
 * EN: Groups the broadcastMemberRemoved tests.
 * ES: Agrupa las pruebas de broadcastMemberRemoved.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('broadcastMemberRemoved', () => {
	/**
	 * EN: Sends the frame to open member sockets.
	 * ES: Envía el frame a los sockets abiertos de los miembros.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('envía el frame a los sockets abiertos de los miembros', () => {
		const registry = createConnectionRegistry();
		const open = {
			readyState: WebSocket.OPEN,
			send: jest.fn(),
		} as unknown as WebSocket;
		const closed = {
			readyState: WebSocket.CLOSED,
			send: jest.fn(),
		} as unknown as WebSocket;
		registry.add(ME, open);
		registry.add(THEM, closed);

		broadcastMemberRemoved(registry, {
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			userId: THEM,
			removedBy: ME,
			memberIds: [ME, THEM],
		});

		expect(open.send).toHaveBeenCalledWith(
			JSON.stringify({
				type: 'member_removed',
				groupId: '44444444-4444-4444-8444-444444444444',
				name: 'Equipo',
				userId: THEM,
				removedBy: ME,
			}),
		);
		expect(closed.send).not.toHaveBeenCalled();
	});
});

/**
 * EN: Groups the attachChatGateway integration tests.
 * ES: Agrupa las pruebas de integración de attachChatGateway.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('attachChatGateway', () => {
	let server: HttpServer;
	let port: number;
	let sockets: WebSocket[];
	let closeGateway: () => void;
	let registry: ConnectionRegistry;

	/**
	 * EN: Resets mocks and auth stubs before each test.
	 * ES: Reinicia mocks y stubs de auth antes de cada prueba.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		jest.clearAllMocks();
		jest.mocked(fetchAuthUser).mockImplementation(
			/**
			 * EN: Resolves ME or THEM depending on the token.
			 * ES: Resuelve ME o THEM según el token.
			 * @param token EN: Bearer token sent by the client. / ES: Token bearer enviado por el cliente.
			 * @returns EN: Fake auth user. / ES: Usuario autenticado falso.
			 */
			(token: string) =>
				Promise.resolve({ id: token === 'token-them' ? THEM : ME } as never),
		);
		jest.mocked(findBetween).mockResolvedValue(acceptedRow);
		jest.mocked(saveMessage).mockResolvedValue({
			id: 'm1',
			from: ME,
			to: THEM,
			body: 'hola',
			at: '2024-01-01T00:00:00.000Z',
		});
		jest.mocked(isGroupMember).mockResolvedValue(false);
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
	 * @param options EN: Optional auth timeout override. / ES: Tiempo de auth opcional.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	async function boot(options?: { authTimeoutMs?: number }): Promise<void> {
		({ server, port } = await listen());
		const gateway = attachChatGateway(server, {
			authTimeoutMs: 5000,
			heartbeatMs: 60_000,
			...options,
		});
		closeGateway = gateway.close;
		registry = gateway.registry;
	}

	/**
	 * EN: Connects an authenticated socket and waits for registration.
	 * ES: Conecta un socket autenticado y espera su registro.
	 * @param token EN: Bearer token for auth. / ES: Token bearer para auth.
	 * @returns EN: Authenticated client socket. / ES: Socket cliente autenticado.
	 */
	async function authedSocket(token = 'token-abc'): Promise<WebSocket> {
		const ws = await connect(port);
		sockets.push(ws);
		ws.send(JSON.stringify({ type: 'auth', token }));
		const before = registry.count();
		for (let i = 0; i < 200 && registry.count() === before; i++) {
			await new Promise(
				/**
				 * EN: Polls the registry until the socket registers.
				 * ES: Sondea el registro hasta que el socket se registra.
				 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				(resolve) => setTimeout(resolve, 5),
			);
		}
		return ws;
	}

	/**
	 * EN: Delivers messages between friends and confirms the sender.
	 * ES: Entrega mensajes entre amigos y confirma al emisor.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('delivers messages between friends and confirms the sender', async () => {
		await boot();
		const receiver = await authedSocket('token-them');
		const sender = await authedSocket('token-me');
		const incoming = nextMessage(receiver);
		const confirmation = nextMessage(sender);

		sender.send(JSON.stringify({ type: 'send', to: THEM, body: 'hola' }));

		expect(await incoming).toEqual({
			type: 'message',
			id: 'm1',
			from: ME,
			to: THEM,
			body: 'hola',
			at: '2024-01-01T00:00:00.000Z',
		});
		expect(await confirmation).toEqual({
			type: 'sent',
			to: THEM,
			id: 'm1',
			at: '2024-01-01T00:00:00.000Z',
		});
		expect(saveMessage).toHaveBeenCalledWith(
			expect.anything(),
			ME,
			THEM,
			'hola',
		);
	});

	/**
	 * EN: Closes when the client never authenticates.
	 * ES: Cierra cuando el cliente nunca se autentica.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('closes when the client never authenticates', async () => {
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
	it('closes on invalid token with an error frame first', async () => {
		await boot();
		jest.mocked(fetchAuthUser).mockRejectedValue(new Error('bad token'));
		const ws = await connect(port);
		sockets.push(ws);
		const error = nextMessage(ws);
		const closed = nextClose(ws);

		ws.send(JSON.stringify({ type: 'auth', token: 'malo' }));

		expect(await error).toEqual({ type: 'error', code: 'UNAUTHORIZED' });
		expect((await closed).code).toBe(CLOSE_AUTH_REQUIRED);
	});

	/**
	 * EN: Closes when the first frame is not auth.
	 * ES: Cierra cuando el primer frame no es auth.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('closes when the first frame is not auth', async () => {
		await boot();
		const ws = await connect(port);
		sockets.push(ws);
		const error = nextMessage(ws);
		const closed = nextClose(ws);

		ws.send(JSON.stringify({ type: 'send', to: THEM, body: 'hola' }));

		expect(await error).toEqual({ type: 'error', code: 'UNAUTHORIZED' });
		expect((await closed).code).toBe(CLOSE_AUTH_REQUIRED);
	});

	/**
	 * EN: Rejects sends to non-friends without persisting.
	 * ES: Rechaza envíos a no amigos sin persistir.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects sends to non-friends without persisting', async () => {
		await boot();
		jest.mocked(findBetween).mockResolvedValue(null);
		const ws = await authedSocket();
		const error = nextMessage(ws);

		ws.send(JSON.stringify({ type: 'send', to: THEM, body: 'hola' }));

		expect(await error).toEqual({ type: 'error', code: 'NOT_FRIENDS' });
		expect(saveMessage).not.toHaveBeenCalled();
	});

	/**
	 * EN: Delivers group messages to member sockets with the group id.
	 * ES: Entrega mensajes de grupo a los sockets miembros con el id del grupo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('delivers group messages to member sockets with the group id', async () => {
		const GROUP = '44444444-4444-4444-8444-444444444444';
		await boot();
		jest.mocked(isGroupMember).mockResolvedValue(true);
		jest.mocked(listMembers).mockResolvedValue([ME, THEM]);
		jest.mocked(saveGroupMessage).mockResolvedValue({
			id: 'm2',
			from: ME,
			to: GROUP,
			body: 'hola a todos',
			at: '2024-01-02T00:00:00.000Z',
		});
		const receiver = await authedSocket('token-them');
		const sender = await authedSocket('token-me');
		const incoming = nextMessage(receiver);
		const confirmation = nextMessage(sender);

		sender.send(
			JSON.stringify({ type: 'send', to: GROUP, body: 'hola a todos' }),
		);

		expect(await incoming).toEqual({
			type: 'message',
			id: 'm2',
			from: ME,
			to: GROUP,
			body: 'hola a todos',
			at: '2024-01-02T00:00:00.000Z',
		});
		expect(await confirmation).toEqual({
			type: 'sent',
			to: GROUP,
			id: 'm2',
			at: '2024-01-02T00:00:00.000Z',
		});
		expect(findBetween).not.toHaveBeenCalled();
	});

	/**
	 * EN: Rejects group sends from non-members without persisting.
	 * ES: Rechaza envíos a grupos de no miembros sin persistir.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects group sends from non-members without persisting', async () => {
		const GROUP = '44444444-4444-4444-8444-444444444444';
		await boot();
		jest.mocked(findBetween).mockResolvedValue(null);
		const ws = await authedSocket();
		const error = nextMessage(ws);

		ws.send(JSON.stringify({ type: 'send', to: GROUP, body: 'hola' }));

		expect(await error).toEqual({ type: 'error', code: 'NOT_FRIENDS' });
		expect(saveGroupMessage).not.toHaveBeenCalled();
		expect(saveMessage).not.toHaveBeenCalled();
	});

	/**
	 * EN: Answers BAD_FRAME to garbage and keeps the connection.
	 * ES: Responde BAD_FRAME a basura y mantiene la conexión.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('answers BAD_FRAME to garbage and keeps the connection', async () => {
		await boot();
		const ws = await authedSocket();
		const first = nextMessage(ws);

		ws.send('esto no es json{{{');
		expect(await first).toEqual({ type: 'error', code: 'BAD_FRAME' });

		const second = nextMessage(ws);
		ws.send(JSON.stringify({ type: 'send' }));
		expect(await second).toEqual({ type: 'error', code: 'BAD_FRAME' });
		expect(ws.readyState).toBe(WebSocket.OPEN);
	});

	/**
	 * EN: Answers INTERNAL_ERROR when persisting fails.
	 * ES: Responde INTERNAL_ERROR cuando falla la persistencia.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('answers INTERNAL_ERROR when persisting fails', async () => {
		await boot();
		jest.mocked(saveMessage).mockRejectedValue(new Error('db down'));
		const ws = await authedSocket();
		const error = nextMessage(ws);

		ws.send(JSON.stringify({ type: 'send', to: THEM, body: 'hola' }));

		expect(await error).toEqual({ type: 'error', code: 'INTERNAL_ERROR' });
		expect(ws.readyState).toBe(WebSocket.OPEN);
	});

	/**
	 * EN: Keeps connections alive across heartbeats.
	 * ES: Mantiene conexiones vivas a través de latidos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('keeps connections alive across heartbeats', async () => {
		({ server, port } = await listen());
		const gateway = attachChatGateway(server, {
			authTimeoutMs: 5000,
			heartbeatMs: 40,
		});
		closeGateway = gateway.close;
		registry = gateway.registry;
		const ws = await authedSocket();

		await new Promise(
			/**
			 * EN: Waits for stray presence messages to arrive.
			 * ES: Espera a que lleguen mensajes de presencia residuales.
			 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(resolve) => setTimeout(resolve, 150),
		);

		expect(ws.readyState).toBe(WebSocket.OPEN);
		expect(gateway.registry.count()).toBe(1);
	});

	/**
	 * EN: Notifies member sockets when the group is deleted.
	 * ES: Avisa a los sockets miembros cuando se borra el grupo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('notifica a los sockets de los miembros cuando se borra el grupo', async () => {
		const GROUP = '44444444-4444-4444-8444-444444444444';
		await boot();
		const member = await authedSocket('token-them');
		const admin = await authedSocket('token-me');
		const toMember = nextMessage(member);
		const toAdmin = nextMessage(admin);

		publishGroupDeleted({
			groupId: GROUP,
			name: 'Equipo',
			memberIds: [ME, THEM],
		});

		const expected = {
			type: 'group_deleted',
			groupId: GROUP,
			name: 'Equipo',
		};
		expect(await toMember).toEqual(expected);
		expect(await toAdmin).toEqual(expected);
	});

	/**
	 * EN: Notifies sockets when a member leaves the group.
	 * ES: Avisa a los sockets cuando un miembro sale del grupo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('notifica a los sockets cuando un miembro sale del grupo', async () => {
		const GROUP = '44444444-4444-4444-8444-444444444444';
		await boot();
		const leaving = await authedSocket('token-them');
		const remaining = await authedSocket('token-me');
		const toLeaving = nextMessage(leaving);
		const toRemaining = nextMessage(remaining);

		publishMemberRemoved({
			groupId: GROUP,
			name: 'Equipo',
			userId: THEM,
			removedBy: ME,
			memberIds: [ME, THEM],
		});

		const expected = {
			type: 'member_removed',
			groupId: GROUP,
			name: 'Equipo',
			userId: THEM,
			removedBy: ME,
		};
		expect(await toLeaving).toEqual(expected);
		expect(await toRemaining).toEqual(expected);
	});

	/**
	 * EN: Notifies sockets when a member joins the group.
	 * ES: Avisa a los sockets cuando un miembro entra en el grupo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('notifica a los sockets cuando un miembro entra en el grupo', async () => {
		const GROUP = '44444444-4444-4444-8444-444444444444';
		await boot();
		const newcomer = await authedSocket('token-them');
		const inviter = await authedSocket('token-me');
		const toNewcomer = nextMessage(newcomer);
		const toInviter = nextMessage(inviter);

		publishMemberAdded({
			groupId: GROUP,
			name: 'Equipo',
			userId: THEM,
			addedBy: ME,
			memberIds: [ME, THEM],
		});

		const expected = {
			type: 'member_added',
			groupId: GROUP,
			name: 'Equipo',
			userId: THEM,
			addedBy: ME,
		};
		expect(await toNewcomer).toEqual(expected);
		expect(await toInviter).toEqual(expected);
	});

	/**
	 * EN: Tolerates a socket failing to receive the notice.
	 * ES: Aguanta que un socket falle al recibir el aviso.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('aguanta que un socket falle al recibir el aviso', async () => {
		await boot();
		const broken = {
			readyState: WebSocket.OPEN,
			send: jest.fn(
				/**
				 * EN: Simulates a broken socket send.
				 * ES: Simula un envío de socket roto.
				 * @returns EN: Nothing, always throws. / ES: Nada, siempre lanza.
				 */
				() => {
					throw new Error('socket roto');
				},
			),
		} as unknown as WebSocket;
		registry.add(THEM, broken);

		expect(() =>
			publishGroupDeleted({
				groupId: '44444444-4444-4444-8444-444444444444',
				name: 'Equipo',
				memberIds: [THEM],
			}),
		).not.toThrow();
		expect(() =>
			publishMemberRemoved({
				groupId: '44444444-4444-4444-8444-444444444444',
				name: 'Equipo',
				userId: THEM,
				removedBy: ME,
				memberIds: [THEM],
			}),
		).not.toThrow();
		expect(() =>
			publishMemberAdded({
				groupId: '44444444-4444-4444-8444-444444444444',
				name: 'Equipo',
				userId: THEM,
				addedBy: ME,
				memberIds: [THEM],
			}),
		).not.toThrow();
	});

	/**
	 * EN: Does not notify non-members of the deleted group.
	 * ES: No avisa a quien no es miembro del grupo borrado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('no avisa a quien no es miembro del grupo borrado', async () => {
		const GROUP = '44444444-4444-4444-8444-444444444444';
		await boot();
		const outsider = await authedSocket('token-them');
		const admin = await authedSocket('token-me');
		const toAdmin = nextMessage(admin);
		const receivedByOutsider: unknown[] = [];
		outsider.on(
			'message',
			/**
			 * EN: Collects messages received by the outsider.
			 * ES: Recoge mensajes recibidos por el ajeno.
			 * @param data EN: Raw message payload. / ES: Contenido crudo del mensaje.
			 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
			 */
			(data) => receivedByOutsider.push(data),
		);

		publishGroupDeleted({
			groupId: GROUP,
			name: 'Equipo',
			memberIds: [ME],
		});

		expect(await toAdmin).toMatchObject({ type: 'group_deleted' });
		await new Promise(
			/**
			 * EN: Waits briefly for the server to settle.
			 * ES: Espera brevemente a que el servidor se estabilice.
			 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(resolve) => setTimeout(resolve, 50),
		);
		expect(receivedByOutsider).toHaveLength(0);
	});

	/**
	 * EN: Shuts everything down with close().
	 * ES: Apaga todo con close().
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('close() shuts everything down', async () => {
		await boot();
		await authedSocket();
		await authedSocket();

		closeGateway();
		await new Promise(
			/**
			 * EN: Waits briefly for the server to settle.
			 * ES: Espera brevemente a que el servidor se estabilice.
			 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(resolve) => setTimeout(resolve, 50),
		);
	});

	/**
	 * EN: Works with default options.
	 * ES: Funciona con opciones por defecto.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('works with default options', async () => {
		({ server, port } = await listen());
		const gateway = attachChatGateway(server);
		closeGateway = gateway.close;
		registry = gateway.registry;
		const ws = await authedSocket();

		expect(ws.readyState).toBe(WebSocket.OPEN);
		expect(registry.count()).toBe(1);
	});

	/**
	 * EN: Skips peers that are no longer open.
	 * ES: Omite pares que ya no están abiertos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('skips peers that are no longer open', async () => {
		await boot();
		const sender = await authedSocket();
		const deadPeer = {
			readyState: WebSocket.CLOSED,
			send: jest.fn(),
		} as unknown as WebSocket;
		registry.add(THEM, deadPeer);
		const confirmation = nextMessage(sender);

		sender.send(JSON.stringify({ type: 'send', to: THEM, body: 'hola' }));

		expect(await confirmation).toMatchObject({ type: 'sent' });
		expect(deadPeer.send).not.toHaveBeenCalled();
	});
});

/**
 * EN: Groups the presence tests.
 * ES: Agrupa las pruebas de presencia.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('presence', () => {
	let server: HttpServer;
	let port: number;
	let sockets: WebSocket[];
	let closeGateway: () => void;

	/**
	 * EN: Resets mocks and auth stubs before each test.
	 * ES: Reinicia mocks y stubs de auth antes de cada prueba.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		jest.clearAllMocks();
		jest.mocked(fetchAuthUser).mockImplementation(
			/**
			 * EN: Resolves ME or THEM depending on the token.
			 * ES: Resuelve ME o THEM según el token.
			 * @param token EN: Bearer token sent by the client. / ES: Token bearer enviado por el cliente.
			 * @returns EN: Fake auth user. / ES: Usuario autenticado falso.
			 */
			(token: string) =>
				Promise.resolve({ id: token === 'token-them' ? THEM : ME } as never),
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
	 * @returns EN: Nothing. / ES: Nada.
	 */
	async function boot(): Promise<void> {
		({ server, port } = await listen());
		const gateway = attachChatGateway(server, {
			authTimeoutMs: 5000,
			heartbeatMs: 60_000,
		});
		closeGateway = gateway.close;
	}

	/**
	 * EN: Waits for the first frame matching a predicate.
	 * ES: Espera el primer frame que cumple un predicado.
	 * @param ws EN: Socket to listen on. / ES: Socket a escuchar.
	 * @param predicate EN: Predicate matching the wanted frame. / ES: Predicado del frame buscado.
	 * @param timeoutMs EN: Timeout in milliseconds. / ES: Tiempo límite en milisegundos.
	 * @returns EN: First matching frame, or rejection on timeout. / ES: Primer frame coincidente, o rechazo al expirar.
	 */
	function waitForFrame(
		ws: WebSocket,
		predicate: (frame: unknown) => boolean,
		timeoutMs = 2000,
	): Promise<unknown> {
		return new Promise(
			/**
			 * EN: Watches messages until the predicate matches or it times out.
			 * ES: Vigila mensajes hasta que el predicado coincide o expira.
			 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
			 * @param reject EN: Promise reject function. / ES: Función reject de la promesa.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(resolve, reject) => {
				const timer = setTimeout(
					/**
					 * EN: Rejects the wait on timeout.
					 * ES: Rechaza la espera al expirar.
					 * @returns EN: Nothing. / ES: Nada.
					 */
					() => {
						ws.off('message', onMessage);
						reject(new Error('timeout esperando frame'));
					},
					timeoutMs,
				);
				/**
				 * EN: Resolves with the first matching frame.
				 * ES: Resuelve con el primer frame coincidente.
				 * @param data EN: Raw message payload. / ES: Contenido crudo del mensaje.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				function onMessage(data: unknown): void {
					let frame: unknown;
					try {
						const text = Buffer.isBuffer(data)
							? data.toString('utf-8')
							: Buffer.from(data as ArrayBuffer).toString('utf-8');
						frame = JSON.parse(text);
					} catch {
						return;
					}
					if (predicate(frame)) {
						clearTimeout(timer);
						ws.off('message', onMessage);
						resolve(frame);
					}
				}
				ws.on('message', onMessage);
			},
		);
	}

	/**
	 * EN: Connects a socket and waits for its presence frame.
	 * ES: Conecta un socket y espera su frame de presencia.
	 * @param token EN: Bearer token for auth. / ES: Token bearer para auth.
	 * @returns EN: Authenticated client socket. / ES: Socket cliente autenticado.
	 */
	async function connectAndAuth(token: string): Promise<WebSocket> {
		const ws = await connect(port);
		sockets.push(ws);
		const presence = waitForFrame(
			ws,
			/**
			 * EN: Matches the initial presence frame.
			 * ES: Detecta el frame inicial de presencia.
			 * @param frame EN: Parsed frame to check. / ES: Frame interpretado a comprobar.
			 * @returns EN: True for presence frames. / ES: Verdadero para frames de presencia.
			 */
			(frame) =>
				typeof frame === 'object' &&
				frame !== null &&
				(frame as { type?: string }).type === 'presence',
		);
		ws.send(JSON.stringify({ type: 'auth', token }));
		await presence;
		await new Promise(
			/**
			 * EN: Waits briefly for the server to settle.
			 * ES: Espera brevemente a que el servidor se estabilice.
			 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(resolve) => setTimeout(resolve, 50),
		);
		return ws;
	}

	/**
	 * EN: Sends the online list right after auth, including self.
	 * ES: Envía la lista en línea tras auth, incluido uno mismo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('sends the online list right after auth, including self', async () => {
		await boot();
		const ws = await connect(port);
		sockets.push(ws);
		const presence = nextMessage(ws);

		ws.send(JSON.stringify({ type: 'auth', token: 'token-abc' }));

		expect(await presence).toEqual({
			type: 'presence',
			online: expect.arrayContaining([ME]),
		});
	});

	/**
	 * EN: Notifies others when a pilot comes online.
	 * ES: Avisa a otros cuando un piloto se conecta.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('notifies others when a pilot comes online', async () => {
		await boot();
		const first = await connectAndAuth('token-abc');
		const changed = waitForFrame(
			first,
			/**
			 * EN: Matches presence-changed frames.
			 * ES: Detecta frames de cambio de presencia.
			 * @param frame EN: Parsed frame to check. / ES: Frame interpretado a comprobar.
			 * @returns EN: True for presence-changed frames. / ES: Verdadero para frames de cambio de presencia.
			 */
			(frame) =>
				typeof frame === 'object' &&
				frame !== null &&
				(frame as { type?: string }).type === 'presence_changed',
		);

		const second = await connect(port);
		sockets.push(second);
		second.send(JSON.stringify({ type: 'auth', token: 'token-them' }));

		expect(await changed).toEqual({
			type: 'presence_changed',
			userId: THEM,
			online: true,
		});
	});

	/**
	 * EN: Does not notify when the same pilot opens a second tab.
	 * ES: No avisa cuando el mismo piloto abre una segunda pestaña.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('does not notify when the same pilot opens a second tab', async () => {
		await boot();
		const first = await connectAndAuth('token-abc');
		const received: unknown[] = [];
		/**
		 * EN: Collects unexpected presence messages.
		 * ES: Recoge mensajes de presencia inesperados.
		 * @param data EN: Raw message payload. / ES: Contenido crudo del mensaje.
		 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
		 */
		const onMessage = (data: unknown): void => {
			received.push(data);
		};
		first.on('message', onMessage);

		await connectAndAuth('token-abc');

		await new Promise(
			/**
			 * EN: Waits for stray presence messages to arrive.
			 * ES: Espera a que lleguen mensajes de presencia residuales.
			 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(resolve) => setTimeout(resolve, 150),
		);
		first.off('message', onMessage);
		expect(received).toHaveLength(0);
	});

	/**
	 * EN: Notifies when the last socket of a pilot closes.
	 * ES: Avisa cuando se cierra el último socket de un piloto.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('notifies when the last socket of a pilot closes', async () => {
		await boot();
		const first = await connectAndAuth('token-abc');
		const second = await connectAndAuth('token-them');
		const changed = waitForFrame(
			first,
			/**
			 * EN: Matches presence-changed frames.
			 * ES: Detecta frames de cambio de presencia.
			 * @param frame EN: Parsed frame to check. / ES: Frame interpretado a comprobar.
			 * @returns EN: True for presence-changed frames. / ES: Verdadero para frames de cambio de presencia.
			 */
			(frame) =>
				typeof frame === 'object' &&
				frame !== null &&
				(frame as { type?: string }).type === 'presence_changed',
		);

		second.close();
		await new Promise(
			/**
			 * EN: Waits briefly for the server to settle.
			 * ES: Espera brevemente a que el servidor se estabilice.
			 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(resolve) => setTimeout(resolve, 50),
		);

		expect(await changed).toEqual({
			type: 'presence_changed',
			userId: THEM,
			online: false,
		});
	});

	/**
	 * EN: Stays silent when one of two tabs closes.
	 * ES: Permanece en silencio cuando se cierra una de dos pestañas.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('stays silent when one of two tabs closes', async () => {
		await boot();
		const first = await connectAndAuth('token-abc');
		const second = await connectAndAuth('token-abc');
		const third = await connectAndAuth('token-them');
		const received: unknown[] = [];
		/**
		 * EN: Collects unexpected presence messages.
		 * ES: Recoge mensajes de presencia inesperados.
		 * @param data EN: Raw message payload. / ES: Contenido crudo del mensaje.
		 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
		 */
		const onMessage = (data: unknown): void => {
			received.push(data);
		};
		third.on('message', onMessage);

		second.close();
		await new Promise(
			/**
			 * EN: Waits for stray presence messages to arrive.
			 * ES: Espera a que lleguen mensajes de presencia residuales.
			 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(resolve) => setTimeout(resolve, 150),
		);

		third.off('message', onMessage);
		expect(received).toHaveLength(0);
		expect(first.readyState).toBe(WebSocket.OPEN);
	});

	/**
	 * EN: Stays silent when a socket closes before auth.
	 * ES: Permanece en silencio cuando un socket cierra antes de auth.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('stays silent when a socket closes before auth', async () => {
		await boot();
		const first = await connectAndAuth('token-abc');
		const received: unknown[] = [];
		/**
		 * EN: Collects unexpected presence messages.
		 * ES: Recoge mensajes de presencia inesperados.
		 * @param data EN: Raw message payload. / ES: Contenido crudo del mensaje.
		 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
		 */
		const onMessage = (data: unknown): void => {
			received.push(data);
		};
		first.on('message', onMessage);

		const ghost = await connect(port);
		sockets.push(ghost);
		ghost.close();
		await new Promise(
			/**
			 * EN: Waits for stray presence messages to arrive.
			 * ES: Espera a que lleguen mensajes de presencia residuales.
			 * @param resolve EN: Promise resolve function. / ES: Función resolve de la promesa.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(resolve) => setTimeout(resolve, 150),
		);

		first.off('message', onMessage);
		expect(received).toHaveLength(0);
	});
});
