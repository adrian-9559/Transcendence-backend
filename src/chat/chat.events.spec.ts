import {
	onGroupDeleted,
	onMemberAdded,
	onMemberRemoved,
	publishGroupDeleted,
	publishMemberAdded,
	publishMemberRemoved,
	type GroupDeletedEvent,
	type MemberAddedEvent,
	type MemberRemovedEvent,
} from './chat.events';

/**
 * EN: Groups the group-deleted event bus tests.
 * ES: Agrupa las pruebas del bus de evento de grupo borrado.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('chat.events', () => {
	/**
	 * EN: Delivers the published event to the subscriber.
	 * ES: Entrega el evento publicado a quien está suscrito.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('entrega el evento a quien está suscrito', () => {
		const received: GroupDeletedEvent[] = [];
		const unsubscribe = onGroupDeleted(
			/**
			 * EN: Collects the received group-deleted event.
			 * ES: Recoge el evento de grupo borrado recibido.
			 * @param event EN: Published group-deleted event. / ES: Evento de grupo borrado publicado.
			 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
			 */
			(event) => received.push(event),
		);

		publishGroupDeleted({
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			memberIds: ['a', 'b'],
		});

		expect(received).toEqual([
			{
				groupId: '44444444-4444-4444-8444-444444444444',
				name: 'Equipo',
				memberIds: ['a', 'b'],
			},
		]);
		unsubscribe();
	});

	/**
	 * EN: Stops delivering after unsubscribing.
	 * ES: Deja de entregar tras darse de baja.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('deja de entregar tras darse de baja', () => {
		const received: GroupDeletedEvent[] = [];
		const unsubscribe = onGroupDeleted(
			/**
			 * EN: Collects the received group-deleted event.
			 * ES: Recoge el evento de grupo borrado recibido.
			 * @param event EN: Published group-deleted event. / ES: Evento de grupo borrado publicado.
			 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
			 */
			(event) => received.push(event),
		);
		unsubscribe();

		publishGroupDeleted({
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			memberIds: [],
		});

		expect(received).toHaveLength(0);
	});

	/**
	 * EN: Does not throw when nobody is subscribed.
	 * ES: No falla si nadie está suscrito.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('no rompe si nadie está suscrito', () => {
		expect(() =>
			publishGroupDeleted({
				groupId: '44444444-4444-4444-8444-444444444444',
				name: 'Equipo',
				memberIds: [],
			}),
		).not.toThrow();
	});
});

/**
 * EN: Groups the member-added event bus tests.
 * ES: Agrupa las pruebas del bus de evento de miembro añadido.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('member added', () => {
	/**
	 * EN: Delivers the published event to the subscriber.
	 * ES: Entrega el evento publicado a quien está suscrito.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('entrega el evento a quien está suscrito', () => {
		const received: MemberAddedEvent[] = [];
		const unsubscribe = onMemberAdded(
			/**
			 * EN: Collects the received member-added event.
			 * ES: Recoge el evento de miembro añadido recibido.
			 * @param event EN: Published member-added event. / ES: Evento de miembro añadido publicado.
			 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
			 */
			(event) => received.push(event),
		);

		publishMemberAdded({
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			userId: 'b',
			addedBy: 'a',
			memberIds: ['a', 'b'],
		});

		expect(received).toEqual([
			{
				groupId: '44444444-4444-4444-8444-444444444444',
				name: 'Equipo',
				userId: 'b',
				addedBy: 'a',
				memberIds: ['a', 'b'],
			},
		]);
		unsubscribe();
	});

	/**
	 * EN: Stops delivering after unsubscribing.
	 * ES: Deja de entregar tras darse de baja.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('deja de entregar tras darse de baja', () => {
		const received: MemberAddedEvent[] = [];
		const unsubscribe = onMemberAdded(
			/**
			 * EN: Collects the received member-added event.
			 * ES: Recoge el evento de miembro añadido recibido.
			 * @param event EN: Published member-added event. / ES: Evento de miembro añadido publicado.
			 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
			 */
			(event) => received.push(event),
		);
		unsubscribe();

		publishMemberAdded({
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			userId: 'b',
			addedBy: 'a',
			memberIds: [],
		});

		expect(received).toHaveLength(0);
	});

	/**
	 * EN: Does not mix member-added with removals or deletions.
	 * ES: No confunde las altas con las salidas ni con el borrado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('no se confunde con las salidas ni con el borrado', () => {
		const added: MemberAddedEvent[] = [];
		const removed: MemberRemovedEvent[] = [];
		const deleted: GroupDeletedEvent[] = [];
		const unsubscribes = [
			onMemberAdded(
				/**
				 * EN: Collects the received member-added event.
				 * ES: Recoge el evento de miembro añadido recibido.
				 * @param event EN: Published member-added event. / ES: Evento de miembro añadido publicado.
				 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
				 */
				(event) => added.push(event),
			),
			onMemberRemoved(
				/**
				 * EN: Collects the received member-removed event.
				 * ES: Recoge el evento de miembro eliminado recibido.
				 * @param event EN: Published member-removed event. / ES: Evento de miembro eliminado publicado.
				 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
				 */
				(event) => removed.push(event),
			),
			onGroupDeleted(
				/**
				 * EN: Collects the received group-deleted event.
				 * ES: Recoge el evento de grupo borrado recibido.
				 * @param event EN: Published group-deleted event. / ES: Evento de grupo borrado publicado.
				 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
				 */
				(event) => deleted.push(event),
			),
		];

		publishMemberAdded({
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			userId: 'b',
			addedBy: 'a',
			memberIds: [],
		});

		expect(added).toHaveLength(1);
		expect(removed).toHaveLength(0);
		expect(deleted).toHaveLength(0);
		for (const unsubscribe of unsubscribes) {
			unsubscribe();
		}
	});
});

/**
 * EN: Groups the member-removed event bus tests.
 * ES: Agrupa las pruebas del bus de evento de miembro eliminado.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('member removed', () => {
	/**
	 * EN: Delivers the published event to the subscriber.
	 * ES: Entrega el evento publicado a quien está suscrito.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('entrega el evento a quien está suscrito', () => {
		const received: MemberRemovedEvent[] = [];
		const unsubscribe = onMemberRemoved(
			/**
			 * EN: Collects the received member-removed event.
			 * ES: Recoge el evento de miembro eliminado recibido.
			 * @param event EN: Published member-removed event. / ES: Evento de miembro eliminado publicado.
			 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
			 */
			(event) => received.push(event),
		);

		publishMemberRemoved({
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			userId: 'b',
			removedBy: 'a',
			memberIds: ['a', 'b'],
		});

		expect(received).toEqual([
			{
				groupId: '44444444-4444-4444-8444-444444444444',
				name: 'Equipo',
				userId: 'b',
				removedBy: 'a',
				memberIds: ['a', 'b'],
			},
		]);
		unsubscribe();
	});

	/**
	 * EN: Stops delivering after unsubscribing.
	 * ES: Deja de entregar tras darse de baja.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('deja de entregar tras darse de baja', () => {
		const received: MemberRemovedEvent[] = [];
		const unsubscribe = onMemberRemoved(
			/**
			 * EN: Collects the received member-removed event.
			 * ES: Recoge el evento de miembro eliminado recibido.
			 * @param event EN: Published member-removed event. / ES: Evento de miembro eliminado publicado.
			 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
			 */
			(event) => received.push(event),
		);
		unsubscribe();

		publishMemberRemoved({
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			userId: 'b',
			removedBy: 'a',
			memberIds: [],
		});

		expect(received).toHaveLength(0);
	});

	/**
	 * EN: Does not mix member-removed with group deletion.
	 * ES: No confunde la salida con el borrado del grupo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('no se confunde con el evento de grupo borrado', () => {
		const deleted: GroupDeletedEvent[] = [];
		const removed: MemberRemovedEvent[] = [];
		const unsubscribeDeleted = onGroupDeleted(
			/**
			 * EN: Collects the received group-deleted event.
			 * ES: Recoge el evento de grupo borrado recibido.
			 * @param event EN: Published group-deleted event. / ES: Evento de grupo borrado publicado.
			 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
			 */
			(event) => deleted.push(event),
		);
		const unsubscribeRemoved = onMemberRemoved(
			/**
			 * EN: Collects the received member-removed event.
			 * ES: Recoge el evento de miembro eliminado recibido.
			 * @param event EN: Published member-removed event. / ES: Evento de miembro eliminado publicado.
			 * @returns EN: New collection length. / ES: Nueva longitud de la colección.
			 */
			(event) => removed.push(event),
		);

		publishMemberRemoved({
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			userId: 'b',
			removedBy: 'a',
			memberIds: [],
		});

		expect(removed).toHaveLength(1);
		expect(deleted).toHaveLength(0);
		unsubscribeDeleted();
		unsubscribeRemoved();
	});
});
