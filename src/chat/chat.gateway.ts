import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { fetchAuthUser } from '../auth/auth.service';
import { logger } from '../common/logger';
import { withAdminDb, withUserDb } from '../database/client';
import {
	chatAuthFrameSchema,
	chatSendFrameSchema,
	type ChatErrorFrame,
	type ChatGroupDeletedFrame,
	type ChatMemberAddedFrame,
	type ChatMemberRemovedFrame,
	type ChatMessage,
	type ChatMessageFrame,
	type ChatPresenceChangedFrame,
	type ChatPresenceFrame,
	type ChatSentFrame,
} from '../models';
import { findBetween } from '../friends/friendships.repository';
import { isGroupMember, listMembers } from '../groups/groups.repository';
import {
	onGroupDeleted,
	onMemberAdded,
	onMemberRemoved,
	type GroupDeletedEvent,
	type MemberAddedEvent,
	type MemberRemovedEvent,
} from './chat.events';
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
	/** Los userId con al menos un socket abierto, sin duplicados. */
	ids(): string[];
}

/**
 * EN: Creates an in-memory registry of open sockets per user.
 * ES: Crea un registro en memoria de sockets abiertos por usuario.
 * @returns EN: Registry backed by a user-to-sockets map. / ES: Registro basado en un mapa de usuario a sockets.
 */
export function createConnectionRegistry(): ConnectionRegistry {
	const connections = new Map<string, Set<WebSocket>>();
	return {
		/**
		 * EN: Registers a socket for a user, creating the set when missing.
		 * ES: Registra un socket para un usuario, creando el conjunto si falta.
		 * @param userId EN: Owner user id. / ES: Identificador del usuario dueño.
		 * @param socket EN: Open socket to track. / ES: Socket abierto a registrar.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		add(userId, socket) {
			let sockets = connections.get(userId);
			if (!sockets) {
				sockets = new Set();
				connections.set(userId, sockets);
			}
			sockets.add(socket);
		},
		/**
		 * EN: Unregisters a socket and drops the user entry when empty.
		 * ES: Elimina un socket y borra la entrada si queda vacía.
		 * @param userId EN: Owner user id. / ES: Identificador del usuario dueño.
		 * @param socket EN: Socket to remove. / ES: Socket a eliminar.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		remove(userId, socket) {
			const sockets = connections.get(userId);
			if (!sockets) return;
			sockets.delete(socket);
			if (sockets.size === 0) connections.delete(userId);
		},
		/**
		 * EN: Returns the open sockets of a user or an empty set.
		 * ES: Devuelve los sockets abiertos de un usuario o un conjunto vacío.
		 * @param userId EN: Owner user id. / ES: Identificador del usuario dueño.
		 * @returns EN: Stored socket set / empty set when the user has none. / ES: Conjunto guardado / conjunto vacío si el usuario no tiene.
		 */
		get(userId) {
			return connections.get(userId) ?? new Set();
		},
		/**
		 * EN: Counts every open socket across all users.
		 * ES: Cuenta todos los sockets abiertos de todos los usuarios.
		 * @returns EN: Total number of sockets. / ES: Número total de sockets.
		 */
		count() {
			let total = 0;
			for (const sockets of connections.values()) total += sockets.size;
			return total;
		},
		/**
		 * EN: Lists user ids with at least one open socket.
		 * ES: Lista los userId con al menos un socket abierto.
		 * @returns EN: Online user ids without duplicates. / ES: Identificadores en línea sin duplicados.
		 */
		ids() {
			return [...connections.keys()];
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
 * EN: Attaches the chat WebSocket gateway to an existing HTTP server.
 * ES: Conecta el gateway WebSocket del chat a un servidor HTTP existente.
 * @param server EN: HTTP server receiving /api/chat upgrades. / ES: Servidor HTTP que recibe upgrades a /api/chat.
 * @param options EN: Registry and timeout overrides. / ES: Registro y tiempos opcionales.
 * @returns EN: Close function and connection registry. / ES: Función de cierre y registro de conexiones.
 */
export function attachChatGateway(
	server: HttpServer,
	options: ChatGatewayOptions = {},
): { close: () => void; registry: ConnectionRegistry } {
	const registry = options.registry ?? createConnectionRegistry();
	const authTimeoutMs = options.authTimeoutMs ?? AUTH_TIMEOUT_MS;
	const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
	const wss = new WebSocketServer({ noServer: true, path: '/api/chat' });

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

	wss.on(
		'connection',
		/**
		 * EN: Registers a new socket and enforces the auth timeout.
		 * ES: Registra un socket nuevo y aplica el tiempo límite de auth.
		 * @param socket EN: Freshly connected chat socket. / ES: Socket de chat recién conectado.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		(socket: ChatSocket) => {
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

			socket.on(
				'message',
				/**
				 * EN: Routes one raw frame to the message handler.
				 * ES: Deriva un frame crudo al manejador de mensajes.
				 * @param raw EN: Raw WebSocket frame payload. / ES: Contenido crudo del frame.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				(raw) => {
					void handleMessage(
						socket,
						rawDataToString(raw),
						authTimer,
						registry,
						wss,
					);
				},
			);
			socket.on(
				'close',
				/**
				 * EN: Cleans the registry and broadcasts offline presence.
				 * ES: Limpia el registro y difunde la presencia offline.
				 * @returns EN: Nothing. / ES: Nada.
				 */
				() => {
					clearTimeout(authTimer);
					if (!socket.userId) return;
					const userId = socket.userId;
					registry.remove(userId, socket);
					if (registry.get(userId).size > 0) return;
					broadcastAll(wss, {
						type: 'presence_changed',
						userId,
						online: false,
					} satisfies ChatPresenceChangedFrame);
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

	/**
	 * EN: Announces a group event without failing the REST caller.
	 * ES: Anuncia un evento de grupo sin fallar a quien llamó por REST.
	 * @param what EN: Short description for the warning log. / ES: Descripción corta para el aviso.
	 * @param send EN: Broadcast action to attempt. / ES: Acción de difusión a intentar.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	const announce = (what: string, send: () => void) => {
		try {
			send();
		} catch (error) {
			logger.warn(
				`Could not announce ${what}: ${
					error instanceof Error ? error.message : 'unknown error'
				}`,
			);
		}
	};
	const unsubscribers = [
		onGroupDeleted(
			/**
			 * EN: Forwards a group-deleted event to member sockets.
			 * ES: Reenvía un evento de grupo borrado a los sockets miembros.
			 * @param event EN: Deleted group payload. / ES: Datos del grupo borrado.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(event) =>
				announce(`the deleted group ${event.groupId}`, () =>
					broadcastGroupDeleted(registry, event),
				),
		),
		onMemberAdded(
			/**
			 * EN: Forwards a member-added event to member sockets.
			 * ES: Reenvía un evento de miembro añadido a los sockets miembros.
			 * @param event EN: Added member payload. / ES: Datos del miembro añadido.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(event) =>
				announce(`the member added to ${event.groupId}`, () =>
					broadcastMemberAdded(registry, event),
				),
		),
		onMemberRemoved(
			/**
			 * EN: Forwards a member-removed event to member sockets.
			 * ES: Reenvía un evento de miembro eliminado a los sockets miembros.
			 * @param event EN: Removed member payload. / ES: Datos del miembro eliminado.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			(event) =>
				announce(`the member removed from ${event.groupId}`, () =>
					broadcastMemberRemoved(registry, event),
				),
		),
	];

	return {
		registry,
		/**
		 * EN: Stops timers, listeners and closes every client socket.
		 * ES: Detiene temporizadores, suscripciones y cierra cada socket.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		close: () => {
			clearInterval(heartbeat);
			for (const unsubscribe of unsubscribers) {
				unsubscribe();
			}
			for (const socket of wss.clients) {
				socket.close(1001, 'Server shutting down');
			}
			server.off('upgrade', onUpgrade);
			wss.close();
		},
	};
}

/**
 * EN: Notifies member sockets that a group no longer exists.
 * ES: Avisa a los sockets miembros de que el grupo ya no existe.
 * @param registry EN: Registry of open sockets. / ES: Registro de sockets abiertos.
 * @param event EN: Deleted group payload. / ES: Datos del grupo borrado.
 * @returns EN: Nothing. / ES: Nada.
 */
export function broadcastGroupDeleted(
	registry: ConnectionRegistry,
	event: GroupDeletedEvent,
): void {
	const frame: ChatGroupDeletedFrame = {
		type: 'group_deleted',
		groupId: event.groupId,
		name: event.name,
	};
	sendToMembers(registry, event.memberIds, frame);
}

/**
 * EN: Notifies member sockets that someone joined the group.
 * ES: Avisa a los sockets miembros de que alguien entró al grupo.
 * @param registry EN: Registry of open sockets. / ES: Registro de sockets abiertos.
 * @param event EN: Added member payload. / ES: Datos del miembro añadido.
 * @returns EN: Nothing. / ES: Nada.
 */
export function broadcastMemberAdded(
	registry: ConnectionRegistry,
	event: MemberAddedEvent,
): void {
	const frame: ChatMemberAddedFrame = {
		type: 'member_added',
		groupId: event.groupId,
		name: event.name,
		userId: event.userId,
		addedBy: event.addedBy,
	};
	sendToMembers(registry, event.memberIds, frame);
}

/**
 * EN: Notifies member sockets that someone left or was removed.
 * ES: Avisa a los sockets miembros de que alguien salió o fue expulsado.
 * @param registry EN: Registry of open sockets. / ES: Registro de sockets abiertos.
 * @param event EN: Removed member payload. / ES: Datos del miembro eliminado.
 * @returns EN: Nothing. / ES: Nada.
 */
export function broadcastMemberRemoved(
	registry: ConnectionRegistry,
	event: MemberRemovedEvent,
): void {
	const frame: ChatMemberRemovedFrame = {
		type: 'member_removed',
		groupId: event.groupId,
		name: event.name,
		userId: event.userId,
		removedBy: event.removedBy,
	};
	sendToMembers(registry, event.memberIds, frame);
}

/**
 * EN: Sends a frame to the open sockets of the listed members.
 * ES: Envía un frame a los sockets abiertos de los miembros listados.
 * @param registry EN: Registry of open sockets. / ES: Registro de sockets abiertos.
 * @param memberIds EN: Member ids to notify. / ES: Identificadores de miembros a avisar.
 * @param frame EN: Frame object to serialize. / ES: Objeto frame a serializar.
 * @returns EN: Nothing. / ES: Nada.
 */
function sendToMembers(
	registry: ConnectionRegistry,
	memberIds: string[],
	frame: object,
): void {
	const payload = JSON.stringify(frame);
	for (const memberId of memberIds) {
		for (const peer of registry.get(memberId)) {
			if (peer.readyState === WebSocket.OPEN) {
				peer.send(payload);
			}
		}
	}
}

/**
 * EN: Sends a frame to every open socket on the server.
 * ES: Envía un frame a todos los sockets abiertos del servidor.
 * @param wss EN: WebSocket server with clients. / ES: Servidor WebSocket con clientes.
 * @param frame EN: Frame object to serialize. / ES: Objeto frame a serializar.
 * @returns EN: Nothing. / ES: Nada.
 */
function broadcastAll(wss: WebSocketServer, frame: object): void {
	const payload = JSON.stringify(frame);
	for (const peer of wss.clients as Set<WebSocket>) {
		if (peer.readyState === WebSocket.OPEN) peer.send(payload);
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
 * EN: Parses one raw frame and routes it to auth or send handling.
 * ES: Interpreta un frame crudo y lo deriva a auth o a envío.
 * @param socket EN: Socket that sent the frame. / ES: Socket que envió el frame.
 * @param raw EN: Frame payload as text. / ES: Contenido del frame como texto.
 * @param authTimer EN: Timer closed after successful auth. / ES: Temporizador cancelado tras auth correcta.
 * @param registry EN: Registry of open sockets. / ES: Registro de sockets abiertos.
 * @param wss EN: WebSocket server for broadcasts. / ES: Servidor WebSocket para difusiones.
 * @returns EN: Nothing. / ES: Nada.
 */
async function handleMessage(
	socket: ChatSocket,
	raw: string,
	authTimer: NodeJS.Timeout,
	registry: ConnectionRegistry,
	wss: WebSocketServer,
): Promise<void> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		sendError(socket, 'BAD_FRAME');
		return;
	}

	if (!socket.userId) {
		await handleAuthFrame(socket, parsed, authTimer, registry, wss);
		return;
	}

	const send = chatSendFrameSchema.safeParse(parsed);
	if (!send.success) {
		sendError(socket, 'BAD_FRAME');
		return;
	}
	await handleSendFrame(socket, send.data.to, send.data.body, registry);
}

/**
 * EN: Validates the auth frame and registers the socket presence.
 * ES: Valida el frame de auth y registra la presencia del socket.
 * @param socket EN: Socket pending authentication. / ES: Socket pendiente de autenticación.
 * @param parsed EN: Parsed frame payload. / ES: Contenido del frame interpretado.
 * @param authTimer EN: Timer closed after successful auth. / ES: Temporizador cancelado tras auth correcta.
 * @param registry EN: Registry of open sockets. / ES: Registro de sockets abiertos.
 * @param wss EN: WebSocket server for broadcasts. / ES: Servidor WebSocket para difusiones.
 * @returns EN: Nothing. / ES: Nada.
 */
async function handleAuthFrame(
	socket: ChatSocket,
	parsed: unknown,
	authTimer: NodeJS.Timeout,
	registry: ConnectionRegistry,
	wss: WebSocketServer,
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

		const presence: ChatPresenceFrame = {
			type: 'presence',
			online: registry.ids(),
		};
		socket.send(JSON.stringify(presence));

		if (registry.get(user.id).size === 1) {
			broadcastAll(wss, {
				type: 'presence_changed',
				userId: user.id,
				online: true,
			} satisfies ChatPresenceChangedFrame);
		}
	} catch {
		sendError(socket, 'UNAUTHORIZED');
		socket.close(CLOSE_AUTH_REQUIRED, 'Invalid token');
	}
}

/**
 * EN: Persists a send frame and delivers it to sender and recipient.
 * ES: Persiste un frame de envío y lo entrega a emisor y destinatario.
 * @param socket EN: Authenticated sender socket. / ES: Socket autenticado del emisor.
 * @param to EN: Recipient user or group id. / ES: Identificador del usuario o grupo destino.
 * @param body EN: Message body to store. / ES: Cuerpo del mensaje a guardar.
 * @param registry EN: Registry of open sockets. / ES: Registro de sockets abiertos.
 * @returns EN: Nothing. / ES: Nada.
 */
async function handleSendFrame(
	socket: ChatSocket,
	to: string,
	body: string,
	registry: ConnectionRegistry,
): Promise<void> {
	const userId = socket.userId as string;

	try {
		const isGroup = await withUserDb(
			userId,
			/**
			 * EN: Checks whether the destination is a group of the sender.
			 * ES: Comprueba si el destino es un grupo del emisor.
			 * @param db EN: Database client with the user session. / ES: Cliente de base de datos con la sesión del usuario.
			 * @returns EN: True when the sender belongs to the group. / ES: Verdadero si el emisor pertenece al grupo.
			 */
			(db) => isGroupMember(db, to, userId),
		);
		if (isGroup) {
			await handleGroupSend(socket, registry, userId, to, body);
			return;
		}

		const saved = await withUserDb(
			userId,
			/**
			 * EN: Validates friendship and persists the direct message.
			 * ES: Valida la amistad y persiste el mensaje directo.
			 * @param db EN: Database client with the user session. / ES: Cliente de base de datos con la sesión del usuario.
			 * @returns EN: Saved message or null without friendship. / ES: Mensaje guardado o null sin amistad.
			 */
			async (db) => {
				const relation = await findBetween(db, userId, to);
				if (!relation || relation.status !== 'accepted') {
					sendError(socket, 'NOT_FRIENDS');
					return null;
				}
				return saveMessage(db, userId, to, body);
			},
		);
		if (!saved) return;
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
 * EN: Persists a group message and delivers it to other members.
 * ES: Persiste un mensaje de grupo y lo entrega a los demás miembros.
 * @param socket EN: Authenticated sender socket. / ES: Socket autenticado del emisor.
 * @param registry EN: Registry of open sockets. / ES: Registro de sockets abiertos.
 * @param senderId EN: Sender user id. / ES: Identificador del usuario emisor.
 * @param groupId EN: Destination group id. / ES: Identificador del grupo destino.
 * @param body EN: Message body to store. / ES: Cuerpo del mensaje a guardar.
 * @returns EN: Nothing. / ES: Nada.
 */
async function handleGroupSend(
	socket: ChatSocket,
	registry: ConnectionRegistry,
	senderId: string,
	groupId: string,
	body: string,
): Promise<void> {
	try {
		const saved: ChatMessage = await withUserDb(
			senderId,
			/**
			 * EN: Persists the group message as the sender.
			 * ES: Persiste el mensaje de grupo como emisor.
			 * @param db EN: Database client with the user session. / ES: Cliente de base de datos con la sesión del usuario.
			 * @returns EN: Saved group message. / ES: Mensaje de grupo guardado.
			 */
			(db) => saveGroupMessage(db, senderId, groupId, body),
		);
		const members = await withAdminDb(
			/**
			 * EN: Lists every member of the group with admin rights.
			 * ES: Lista todos los miembros del grupo con permisos de admin.
			 * @param db EN: Admin database client. / ES: Cliente de base de datos admin.
			 * @returns EN: Member user ids. / ES: Identificadores de los miembros.
			 */
			(db) => listMembers(db, groupId),
		);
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
 * EN: Sends an error frame when the socket is still open.
 * ES: Envía un frame de error si el socket sigue abierto.
 * @param socket EN: Socket receiving the error. / ES: Socket que recibe el error.
 * @param code EN: Error code to report. / ES: Código de error a informar.
 * @returns EN: Nothing. / ES: Nada.
 */
export function sendError(
	socket: WebSocket,
	code: ChatErrorFrame['code'],
): void {
	if (socket.readyState === WebSocket.OPEN) {
		socket.send(JSON.stringify({ type: 'error', code }));
	}
}
