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

describe('chat.events', () => {
	it('entrega el evento a quien está suscrito', () => {
		const received: GroupDeletedEvent[] = [];
		const unsubscribe = onGroupDeleted((event) => received.push(event));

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

	it('deja de entregar tras darse de baja', () => {
		const received: GroupDeletedEvent[] = [];
		const unsubscribe = onGroupDeleted((event) => received.push(event));
		unsubscribe();

		publishGroupDeleted({
			groupId: '44444444-4444-4444-8444-444444444444',
			name: 'Equipo',
			memberIds: [],
		});

		expect(received).toHaveLength(0);
	});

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

describe('member added', () => {
	it('entrega el evento a quien está suscrito', () => {
		const received: MemberAddedEvent[] = [];
		const unsubscribe = onMemberAdded((event) => received.push(event));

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

	it('deja de entregar tras darse de baja', () => {
		const received: MemberAddedEvent[] = [];
		const unsubscribe = onMemberAdded((event) => received.push(event));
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

	it('no se confunde con las salidas ni con el borrado', () => {
		const added: MemberAddedEvent[] = [];
		const removed: MemberRemovedEvent[] = [];
		const deleted: GroupDeletedEvent[] = [];
		const unsubscribes = [
			onMemberAdded((event) => added.push(event)),
			onMemberRemoved((event) => removed.push(event)),
			onGroupDeleted((event) => deleted.push(event)),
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

describe('member removed', () => {
	it('entrega el evento a quien está suscrito', () => {
		const received: MemberRemovedEvent[] = [];
		const unsubscribe = onMemberRemoved((event) => received.push(event));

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

	it('deja de entregar tras darse de baja', () => {
		const received: MemberRemovedEvent[] = [];
		const unsubscribe = onMemberRemoved((event) => received.push(event));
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

	it('no se confunde con el evento de grupo borrado', () => {
		const deleted: GroupDeletedEvent[] = [];
		const removed: MemberRemovedEvent[] = [];
		const unsubscribeDeleted = onGroupDeleted((event) => deleted.push(event));
		const unsubscribeRemoved = onMemberRemoved((event) => removed.push(event));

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
