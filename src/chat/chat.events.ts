/**
 * Bus de eventos del chat: el puente entre las rutas HTTP y el
 * gateway de WebSocket.
 *
 * Lo que pasa en un grupo por REST (borrarlo, sacar a un miembro) tiene
 * que llegar a sus miembros conectados por el socket. Aquí se publica
 * el hecho y el gateway lo reparte; así el servicio de grupos no sabe
 * nada de sockets y el gateway no sabe nada de grupos.
 *
 * En memoria, como el `ConnectionRegistry`: con una sola instancia
 * (nuestro caso en Render) basta. Si algún día hay varias, este es el
 * punto a sustituir por Redis pub/sub; el protocolo no cambia.
 */
import { EventEmitter } from 'node:events';

export interface GroupDeletedEvent {
	groupId: string;
	name: string;
	/** Miembros que tenía el grupo: son los que deben recibir el aviso. */
	memberIds: string[];
}

export interface MemberAddedEvent {
	groupId: string;
	name: string;
	/** Miembro que acaba de entrar. */
	userId: string;
	/** Quien lo invitó (si se añadió solo, es él mismo). */
	addedBy: string;
	/**
	 * Miembros del grupo ya con el nuevo dentro: son los que oyen el
	 * aviso.
	 */
	memberIds: string[];
}

export interface MemberRemovedEvent {
	groupId: string;
	name: string;
	/** Miembro que sale o es expulsado. */
	userId: string;
	/** Quien lo sacó (si se va solo, es él mismo). */
	removedBy: string;
	/**
	 * Miembros del grupo justo antes de la salida (incluye al que se
	 * va): son los que oyen el aviso.
	 */
	memberIds: string[];
}

const GROUP_DELETED = 'group_deleted';
const MEMBER_ADDED = 'member_added';
const MEMBER_REMOVED = 'member_removed';

const emitter = new EventEmitter();

/** Publica el evento: lo escucha el gateway, si está montado. */
export function publishGroupDeleted(event: GroupDeletedEvent): void {
	emitter.emit(GROUP_DELETED, event);
}

/** Publica la entrada de un miembro: lo escucha el gateway, si está montado. */
export function publishMemberAdded(event: MemberAddedEvent): void {
	emitter.emit(MEMBER_ADDED, event);
}

/** Publica la salida de un miembro: lo escucha el gateway, si está montado. */
export function publishMemberRemoved(event: MemberRemovedEvent): void {
	emitter.emit(MEMBER_REMOVED, event);
}

/**
 * Se suscribe al evento. Devuelve la función para darse de baja
 * (el gateway la llama al cerrarse: sin ella, cada montaje dejaría un
 * listener colgando).
 */
export function onGroupDeleted(
	handler: (event: GroupDeletedEvent) => void,
): () => void {
	emitter.on(GROUP_DELETED, handler);
	return () => {
		emitter.off(GROUP_DELETED, handler);
	};
}

/** Igual que `onGroupDeleted`, pero para las entradas de miembros. */
export function onMemberAdded(
	handler: (event: MemberAddedEvent) => void,
): () => void {
	emitter.on(MEMBER_ADDED, handler);
	return () => {
		emitter.off(MEMBER_ADDED, handler);
	};
}

/** Igual que `onGroupDeleted`, pero para las salidas de miembros. */
export function onMemberRemoved(
	handler: (event: MemberRemovedEvent) => void,
): () => void {
	emitter.on(MEMBER_REMOVED, handler);
	return () => {
		emitter.off(MEMBER_REMOVED, handler);
	};
}
