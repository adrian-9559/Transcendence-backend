import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { fetchAuthUser } from '../auth/auth.service';
import {
	getSupabaseAdminClient,
	getUserScopedClient,
} from '../supabase/supabase.client';
import {
	chatAuthFrameSchema,
	chatSendFrameSchema,
	type ChatErrorFrame,
	type ChatMessage,
	type ChatMessageFrame,
	type ChatSentFrame,
} from '../models';
import { findBetween } from '../friends/friendships.repository';
import { isGroupMember, listMembers } from '../groups/groups.repository';
import { saveGroupMessage, saveMessage } from './chat.repository';

/** Cierre cuando el cliente no se autentica en plazo o el token no vale. */
export const CLOSE_AUTH_REQUIRED = 4401;
export const AUTH_TIMEOUT_MS = 5000;
export const HEARTBEAT_MS = 30000;

interface ChatSocket extends WebSocket {
	userId?: string;
	token?: string;
	isAlive?: boolean;
}

export interface ConnectionRegistry {
	add(userId: string, socket: WebSocket): void;
	remove(userId: string, socket: WebSocket): void;
	get(userId: string): Set<WebSocket>;
	count(): number;
}

/**
 * Conexiones abiertas por usuario. En memoria: con una sola instancia
 * (nuestro caso en Render) basta. Si algún día hay varias, este es el
 * punto a sustituir por Redis pub/sub; el gateway solo usa esta
 * interfaz y no sabría la diferencia.
 */
export function createConnectionRegistry(): ConnectionRegistry {
	const connections = new Map<string, Set<WebSocket>>();
	return {
		add(userId, socket) {
			let sockets = connections.get(userId);
			if (!sockets) {
				sockets = new Set();
				connections.set(userId, sockets);
			}
			sockets.add(socket);
		},
		remove(userId, socket) {
			const sockets = connections.get(userId);
			if (!sockets) return;
			sockets.delete(socket);
			if (sockets.size === 0) connections.delete(userId);
		},
		get(userId) {
			return connections.get(userId) ?? new Set();
		},
		count() {
			let total = 0;
			for (const sockets of connections.values()) total += sockets.size;
			return total;
		},
	};
}

export interface ChatGatewayOptions {
	registry?: ConnectionRegistry;
	authTimeoutMs?: number;
	heartbeatMs?: number;
}

export interface HeartbeatSocket {
	isAlive?: boolean;
	ping: () => void;
	terminate: () => void;
}

/**
 * Una pasada del heartbeat: termina los sockets que no respondieron
 * al último ping y marca el resto para comprobar en la siguiente.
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
 * Engancha el chat al servidor HTTP ya existente (`ws` con `path`:
 * solo atiende upgrades a `/api/chat`). El primer frame debe ser
 * `auth` con el Bearer (nunca en query: acabaría en los logs de
 * acceso); a partir de ahí, frames `send` que se persisten y se
 * entregan si el destinatario está conectado.
 */
export function attachChatGateway(
	server: HttpServer,
	options: ChatGatewayOptions = {},
): { close: () => void; registry: ConnectionRegistry } {
	const registry = options.registry ?? createConnectionRegistry();
	const authTimeoutMs = options.authTimeoutMs ?? AUTH_TIMEOUT_MS;
	const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
	const wss = new WebSocketServer({ server, path: '/api/chat' });

	wss.on('connection', (socket: ChatSocket) => {
		socket.isAlive = true;
		socket.on('pong', () => {
			socket.isAlive = true;
		});

		const authTimer = setTimeout(() => {
			socket.close(CLOSE_AUTH_REQUIRED, 'Authentication required');
		}, authTimeoutMs);
		// Que el timer no mantenga vivo el proceso en tests.
		authTimer.unref();

		socket.on('message', (raw) => {
			void handleMessage(socket, rawDataToString(raw), authTimer, registry);
		});
		socket.on('close', () => {
			clearTimeout(authTimer);
			if (socket.userId) registry.remove(socket.userId, socket);
		});
		socket.on('error', () => {
			// El 'close' posterior limpia el registro; aquí no se hace nada.
		});
	});

	const heartbeat = setInterval(
		() => heartbeatTick(wss.clients as Set<HeartbeatSocket>),
		heartbeatMs,
	);
	heartbeat.unref();

	return {
		registry,
		close: () => {
			clearInterval(heartbeat);
			for (const socket of wss.clients) {
				socket.close(1001, 'Server shutting down');
			}
			wss.close();
		},
	};
}

/** Frames de `ws` llegan como `RawData`: normaliza a texto. */
function rawDataToString(raw: RawData): string {
	if (typeof raw === 'string') return raw;
	if (Buffer.isBuffer(raw)) return raw.toString('utf-8');
	if (Array.isArray(raw)) return Buffer.concat(raw).toString('utf-8');
	return Buffer.from(raw).toString('utf-8');
}

async function handleMessage(
	socket: ChatSocket,
	raw: string,
	authTimer: NodeJS.Timeout,
	registry: ConnectionRegistry,
): Promise<void> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		sendError(socket, 'BAD_FRAME');
		return;
	}

	if (!socket.userId) {
		await handleAuthFrame(socket, parsed, authTimer, registry);
		return;
	}

	const send = chatSendFrameSchema.safeParse(parsed);
	if (!send.success) {
		sendError(socket, 'BAD_FRAME');
		return;
	}
	await handleSendFrame(socket, send.data.to, send.data.body, registry);
}

async function handleAuthFrame(
	socket: ChatSocket,
	parsed: unknown,
	authTimer: NodeJS.Timeout,
	registry: ConnectionRegistry,
): Promise<void> {
	const auth = chatAuthFrameSchema.safeParse(parsed);
	if (!auth.success) {
		sendError(socket, 'UNAUTHORIZED');
		socket.close(CLOSE_AUTH_REQUIRED, 'Authentication required');
		return;
	}

	try {
		const user = await fetchAuthUser(auth.data.token);
		socket.userId = user.id;
		socket.token = auth.data.token;
		clearTimeout(authTimer);
		registry.add(user.id, socket);
	} catch {
		sendError(socket, 'UNAUTHORIZED');
		socket.close(CLOSE_AUTH_REQUIRED, 'Invalid token');
	}
}

async function handleSendFrame(
	socket: ChatSocket,
	to: string,
	body: string,
	registry: ConnectionRegistry,
): Promise<void> {
	const userId = socket.userId as string;
	const token = socket.token as string;

	try {
		const scoped = getUserScopedClient(token);
		if (await isGroupMember(scoped, to, userId)) {
			await handleGroupSend(socket, registry, scoped, userId, to, body);
			return;
		}

		const relation = await findBetween(scoped, userId, to);
		if (!relation || relation.status !== 'accepted') {
			sendError(socket, 'NOT_FRIENDS');
			return;
		}

		const saved: ChatMessage = await saveMessage(scoped, userId, to, body);
		const delivered: ChatMessageFrame = {
			type: 'message',
			id: saved.id,
			from: userId,
			to,
			body: saved.body,
			at: saved.at,
		};
		for (const peer of registry.get(to)) {
			if (peer.readyState === WebSocket.OPEN) {
				peer.send(JSON.stringify(delivered));
			}
		}
		const confirmation: ChatSentFrame = {
			type: 'sent',
			to,
			id: saved.id,
			at: saved.at,
		};
		socket.send(JSON.stringify(confirmation));
	} catch {
		sendError(socket, 'INTERNAL_ERROR');
	}
}

/**
 * Mensaje a un grupo: persiste con destino = grupo y lo entrega a los
 * sockets abiertos de todos los miembros menos el propio (que recibe
 * la confirmación, como en 1:1).
 */
async function handleGroupSend(
	socket: ChatSocket,
	registry: ConnectionRegistry,
	scoped: ReturnType<typeof getUserScopedClient>,
	senderId: string,
	groupId: string,
	body: string,
): Promise<void> {
	try {
		const saved: ChatMessage = await saveGroupMessage(
			scoped,
			senderId,
			groupId,
			body,
		);
		// Con admin: la RLS de group_members solo deja ver la fila propia
		// y el abanico necesita todos los miembros. La membresía del
		// emisor ya se comprobó antes con su token.
		const members = await listMembers(getSupabaseAdminClient(), groupId);
		for (const memberId of members) {
			if (memberId === senderId) continue;
			for (const peer of registry.get(memberId)) {
				if (peer.readyState === WebSocket.OPEN) {
					peer.send(
						JSON.stringify({
							type: 'message',
							id: saved.id,
							from: senderId,
							to: groupId,
							body: saved.body,
							at: saved.at,
						} satisfies ChatMessageFrame),
					);
				}
			}
		}
		const confirmation: ChatSentFrame = {
			type: 'sent',
			to: groupId,
			id: saved.id,
			at: saved.at,
		};
		socket.send(JSON.stringify(confirmation));
	} catch {
		sendError(socket, 'INTERNAL_ERROR');
	}
}

/**
 * Envía un frame de error si el socket sigue abierto. Exportada para
 * testearla directa: provocarla por integración exigiría una carrera
 * entre cierre y error.
 */
export function sendError(
	socket: WebSocket,
	code: ChatErrorFrame['code'],
): void {
	if (socket.readyState === WebSocket.OPEN) {
		socket.send(JSON.stringify({ type: 'error', code }));
	}
}
