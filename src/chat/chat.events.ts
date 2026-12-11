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

/**
 * EN: Publishes a group-deleted event on the in-memory bus.
 * ES: Publica un evento de grupo borrado en el bus en memoria.
 * @param event EN: Deleted group payload. / ES: Datos del grupo borrado.
 * @returns EN: Nothing. / ES: Nada.
 */
export function publishGroupDeleted(event: GroupDeletedEvent): void {
	emitter.emit(GROUP_DELETED, event);
}

/**
 * EN: Publishes a member-added event on the in-memory bus.
 * ES: Publica un evento de miembro añadido en el bus en memoria.
 * @param event EN: Added member payload. / ES: Datos del miembro añadido.
 * @returns EN: Nothing. / ES: Nada.
 */
export function publishMemberAdded(event: MemberAddedEvent): void {
	emitter.emit(MEMBER_ADDED, event);
}

/**
 * EN: Publishes a member-removed event on the in-memory bus.
 * ES: Publica un evento de miembro eliminado en el bus en memoria.
 * @param event EN: Removed member payload. / ES: Datos del miembro eliminado.
 * @returns EN: Nothing. / ES: Nada.
 */
export function publishMemberRemoved(event: MemberRemovedEvent): void {
	emitter.emit(MEMBER_REMOVED, event);
}

/**
 * EN: Subscribes to group-deleted events and returns an unsubscribe function.
 * ES: Suscribe al evento de grupo borrado y devuelve la función para darse de baja.
 * @param handler EN: Callback invoked with the event. / ES: Función llamada con el evento.
 * @returns EN: Function that removes the listener. / ES: Función que elimina el suscriptor.
 */
export function onGroupDeleted(
	handler: (event: GroupDeletedEvent) => void,
): () => void {
	emitter.on(GROUP_DELETED, handler);
	/**
	 * EN: Removes the group-deleted listener.
	 * ES: Elimina el suscriptor del evento de grupo borrado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	return () => {
		emitter.off(GROUP_DELETED, handler);
	};
}

/**
 * EN: Subscribes to member-added events and returns an unsubscribe function.
 * ES: Suscribe al evento de miembro añadido y devuelve la función para darse de baja.
 * @param handler EN: Callback invoked with the event. / ES: Función llamada con el evento.
 * @returns EN: Function that removes the listener. / ES: Función que elimina el suscriptor.
 */
export function onMemberAdded(
	handler: (event: MemberAddedEvent) => void,
): () => void {
	emitter.on(MEMBER_ADDED, handler);
	/**
	 * EN: Removes the member-added listener.
	 * ES: Elimina el suscriptor del evento de miembro añadido.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	return () => {
		emitter.off(MEMBER_ADDED, handler);
	};
}

/**
 * EN: Subscribes to member-removed events and returns an unsubscribe function.
 * ES: Suscribe al evento de miembro eliminado y devuelve la función para darse de baja.
 * @param handler EN: Callback invoked with the event. / ES: Función llamada con el evento.
 * @returns EN: Function that removes the listener. / ES: Función que elimina el suscriptor.
 */
export function onMemberRemoved(
	handler: (event: MemberRemovedEvent) => void,
): () => void {
	emitter.on(MEMBER_REMOVED, handler);
	/**
	 * EN: Removes the member-removed listener.
	 * ES: Elimina el suscriptor del evento de miembro eliminado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	return () => {
		emitter.off(MEMBER_REMOVED, handler);
	};
}
