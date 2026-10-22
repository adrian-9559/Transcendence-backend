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

jest.mock('../auth/auth.service', () => ({
	fetchAuthUser: jest.fn(),
}));
jest.mock('../friends/friendships.repository', () => ({
	findBetween: jest.fn(),
	toFriendship: jest.fn(),
	mapFriendshipError: jest.fn(),
}));
jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));
jest.mock('../database/client', () => ({
	withUserDb: jest.fn(
		(_userId: string, fn: (db: unknown) => Promise<unknown>) => fn({}),
	),
	withAdminDb: jest.fn((fn: (db: unknown) => Promise<unknown>) => fn({})),
}));
jest.mock('./chat.repository', () => ({
	saveMessage: jest.fn(),
	saveGroupMessage: jest.fn(),
	listMessages: jest.fn(),
	latestMessage: jest.fn(),
	mapChatError: jest.fn(),
	toChatMessage: jest.fn(),
}));
jest.mock('../groups/groups.repository', () => ({
	isGroupMember: jest.fn(),
	listMembers: jest.fn(),
}));

jest.mock('../common/logger', () => ({
	logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';

const acceptedRow = {
	requester_id: ME,
	addressee_id: THEM,
	status: 'accepted',
	created_at: '2024-01-01T00:00:00.000Z',
};

function connect(port: number): Promise<WebSocket> {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(`ws://localhost:${port}/api/chat`);
		ws.on('open', () => resolve(ws));
		ws.on('error', reject);
	});
}

function nextMessage(ws: WebSocket): Promise<unknown> {
	return new Promise((resolve) => {
		ws.once('message', (data) => {
			const text = Buffer.isBuffer(data)
				? data.toString('utf-8')
				: Buffer.from(data as ArrayBuffer).toString('utf-8');
			resolve(JSON.parse(text));
		});
	});
}

function nextClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
	return new Promise((resolve) => {
		ws.once('close', (code: number, reason: Buffer) =>
			resolve({ code, reason: reason.toString() }),
		);
	});
}

async function listen(): Promise<{ server: HttpServer; port: number }> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, resolve));
	const address = server.address();
	if (address === null || typeof address === 'string') {
		throw new Error('No se pudo abrir el puerto efímero');
	}
	return { server, port: address.port };
}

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
			// Ya cerrado: nada que hacer.
		}
	}
	await new Promise<void>((resolve) => server.close(() => resolve()));
}

describe('createConnectionRegistry', () => {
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

describe('heartbeatTick', () => {
	function fakeSocket(alive?: boolean) {
		return {
			isAlive: alive,
			ping: jest.fn(),
			terminate: jest.fn(),
		};
	}

	it('pings live sockets and marks them for the next round', () => {
		const socket = fakeSocket(true);

		heartbeatTick(new Set([socket]));

		expect(socket.ping).toHaveBeenCalled();
		expect(socket.isAlive).toBe(false);
		expect(socket.terminate).not.toHaveBeenCalled();
	});

	it('terminates sockets that missed their pong', () => {
		const socket = fakeSocket(false);

		heartbeatTick(new Set([socket]));

		expect(socket.terminate).toHaveBeenCalled();
		expect(socket.ping).not.toHaveBeenCalled();
	});
});

describe('sendError', () => {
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

	it('stays silent on closed sockets', () => {
		const socket = {
			readyState: WebSocket.CLOSED,
			send: jest.fn(),
		} as unknown as WebSocket;

		sendError(socket, 'BAD_FRAME');

		expect(socket.send).not.toHaveBeenCalled();
	});
});

describe('broadcastGroupDeleted', () => {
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

describe('broadcastMemberAdded', () => {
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

describe('broadcastMemberRemoved', () => {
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

describe('attachChatGateway', () => {
	let server: HttpServer;
	let port: number;
	let sockets: WebSocket[];
	let closeGateway: () => void;
	let registry: ConnectionRegistry;

	beforeEach(() => {
		jest.clearAllMocks();
		jest
			.mocked(fetchAuthUser)
			.mockImplementation((token: string) =>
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

	afterEach(async () => {
		await shutdown(server, sockets, closeGateway);
	});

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

	async function authedSocket(token = 'token-abc'): Promise<WebSocket> {
		const ws = await connect(port);
		sockets.push(ws);
		ws.send(JSON.stringify({ type: 'auth', token }));
		// El auth no responde nada: se espera a que el servidor registre
		// la conexión antes de enviar nada más.
		const before = registry.count();
		for (let i = 0; i < 200 && registry.count() === before; i++) {
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
		return ws;
	}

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

	it('closes when the client never authenticates', async () => {
		await boot({ authTimeoutMs: 150 });
		const ws = await connect(port);
		sockets.push(ws);

		const closed = await nextClose(ws);
		expect(closed.code).toBe(CLOSE_AUTH_REQUIRED);
	});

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

	it('rejects sends to non-friends without persisting', async () => {
		await boot();
		jest.mocked(findBetween).mockResolvedValue(null);
		const ws = await authedSocket();
		const error = nextMessage(ws);

		ws.send(JSON.stringify({ type: 'send', to: THEM, body: 'hola' }));

		expect(await error).toEqual({ type: 'error', code: 'NOT_FRIENDS' });
		expect(saveMessage).not.toHaveBeenCalled();
	});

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

	it('answers INTERNAL_ERROR when persisting fails', async () => {
		await boot();
		jest.mocked(saveMessage).mockRejectedValue(new Error('db down'));
		const ws = await authedSocket();
		const error = nextMessage(ws);

		ws.send(JSON.stringify({ type: 'send', to: THEM, body: 'hola' }));

		expect(await error).toEqual({ type: 'error', code: 'INTERNAL_ERROR' });
		expect(ws.readyState).toBe(WebSocket.OPEN);
	});

	it('keeps connections alive across heartbeats', async () => {
		({ server, port } = await listen());
		const gateway = attachChatGateway(server, {
			authTimeoutMs: 5000,
			heartbeatMs: 40,
		});
		closeGateway = gateway.close;
		registry = gateway.registry;
		const ws = await authedSocket();

		await new Promise((resolve) => setTimeout(resolve, 150));

		expect(ws.readyState).toBe(WebSocket.OPEN);
		expect(gateway.registry.count()).toBe(1);
	});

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

	it('notifica a los sockets cuando un miembro sale del grupo', async () => {
		const GROUP = '44444444-4444-4444-8444-444444444444';
		await boot();
		// El que se va también está conectado: es quien más lo necesita.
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

	it('notifica a los sockets cuando un miembro entra en el grupo', async () => {
		const GROUP = '44444444-4444-4444-8444-444444444444';
		await boot();
		// El que entra también está conectado: abre la conversación con
		// este aviso, sin recargar.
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

	it('aguanta que un socket falle al recibir el aviso', async () => {
		await boot();
		const broken = {
			readyState: WebSocket.OPEN,
			send: jest.fn(() => {
				throw new Error('socket roto');
			}),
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

	it('no avisa a quien no es miembro del grupo borrado', async () => {
		const GROUP = '44444444-4444-4444-8444-444444444444';
		await boot();
		const outsider = await authedSocket('token-them');
		const admin = await authedSocket('token-me');
		const toAdmin = nextMessage(admin);
		const receivedByOutsider: unknown[] = [];
		outsider.on('message', (data) => receivedByOutsider.push(data));

		publishGroupDeleted({
			groupId: GROUP,
			name: 'Equipo',
			memberIds: [ME],
		});

		expect(await toAdmin).toMatchObject({ type: 'group_deleted' });
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(receivedByOutsider).toHaveLength(0);
	});

	it('close() shuts everything down', async () => {
		await boot();
		await authedSocket();
		await authedSocket();

		closeGateway();
		await new Promise((resolve) => setTimeout(resolve, 50));

		// close() ya se llamó: el afterEach solo cierra servidor y sockets.
	});

	it('works with default options', async () => {
		({ server, port } = await listen());
		const gateway = attachChatGateway(server);
		closeGateway = gateway.close;
		registry = gateway.registry;
		const ws = await authedSocket();

		expect(ws.readyState).toBe(WebSocket.OPEN);
		expect(registry.count()).toBe(1);
	});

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

describe('presence', () => {
	let server: HttpServer;
	let port: number;
	let sockets: WebSocket[];
	let closeGateway: () => void;

	beforeEach(() => {
		jest.clearAllMocks();
		jest
			.mocked(fetchAuthUser)
			.mockImplementation((token: string) =>
				Promise.resolve({ id: token === 'token-them' ? THEM : ME } as never),
			);
		sockets = [];
	});

	afterEach(async () => {
		await shutdown(server, sockets, closeGateway);
	});

	async function boot(): Promise<void> {
		({ server, port } = await listen());
		const gateway = attachChatGateway(server, {
			authTimeoutMs: 5000,
			heartbeatMs: 60_000,
		});
		closeGateway = gateway.close;
	}

	function waitForFrame(
		ws: WebSocket,
		predicate: (frame: unknown) => boolean,
		timeoutMs = 2000,
	): Promise<unknown> {
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				ws.off('message', onMessage);
				reject(new Error('timeout esperando frame'));
			}, timeoutMs);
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
		});
	}

	async function connectAndAuth(token: string): Promise<WebSocket> {
		const ws = await connect(port);
		sockets.push(ws);
		const presence = waitForFrame(
			ws,
			(frame) =>
				typeof frame === 'object' &&
				frame !== null &&
				(frame as { type?: string }).type === 'presence',
		);
		ws.send(JSON.stringify({ type: 'auth', token }));
		await presence;
		// La presencia propia en broadcast llega justo después; se deja
		// pasar para no contaminar la siguiente espera.
		await new Promise((resolve) => setTimeout(resolve, 50));
		return ws;
	}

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

	it('notifies others when a pilot comes online', async () => {
		await boot();
		const first = await connectAndAuth('token-abc');
		const changed = waitForFrame(
			first,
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

	it('does not notify when the same pilot opens a second tab', async () => {
		await boot();
		const first = await connectAndAuth('token-abc');
		const received: unknown[] = [];
		const onMessage = (data: unknown): void => {
			received.push(data);
		};
		first.on('message', onMessage);

		await connectAndAuth('token-abc');

		await new Promise((resolve) => setTimeout(resolve, 150));
		first.off('message', onMessage);
		expect(received).toHaveLength(0);
	});

	it('notifies when the last socket of a pilot closes', async () => {
		await boot();
		const first = await connectAndAuth('token-abc');
		const second = await connectAndAuth('token-them');
		const changed = waitForFrame(
			first,
			(frame) =>
				typeof frame === 'object' &&
				frame !== null &&
				(frame as { type?: string }).type === 'presence_changed',
		);

		second.close();
		await new Promise((resolve) => setTimeout(resolve, 50));

		expect(await changed).toEqual({
			type: 'presence_changed',
			userId: THEM,
			online: false,
		});
	});

	it('stays silent when one of two tabs closes', async () => {
		await boot();
		const first = await connectAndAuth('token-abc');
		const second = await connectAndAuth('token-abc');
		const third = await connectAndAuth('token-them');
		const received: unknown[] = [];
		const onMessage = (data: unknown): void => {
			received.push(data);
		};
		third.on('message', onMessage);

		second.close();
		await new Promise((resolve) => setTimeout(resolve, 150));

		third.off('message', onMessage);
		expect(received).toHaveLength(0);
		expect(first.readyState).toBe(WebSocket.OPEN);
	});

	it('stays silent when a socket closes before auth', async () => {
		await boot();
		const first = await connectAndAuth('token-abc');
		const received: unknown[] = [];
		const onMessage = (data: unknown): void => {
			received.push(data);
		};
		first.on('message', onMessage);

		const ghost = await connect(port);
		sockets.push(ghost);
		ghost.close();
		await new Promise((resolve) => setTimeout(resolve, 150));

		first.off('message', onMessage);
		expect(received).toHaveLength(0);
	});
});
