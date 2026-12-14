import { fetchAuthUser } from '../auth/auth.service';
import { findBetween } from '../friends/friendships.repository';
import { withUserDb } from '../database/client';
import { getConversations, getHistory } from './chat.service';

jest.mock('../auth/auth.service', () => ({
	fetchAuthUser: jest.fn(),
}));
jest.mock('../friends/friendships.repository', () => ({
	findBetween: jest.fn(),
	listForUser: jest.fn(),
}));
jest.mock('../friends/friends.service', () => ({
	enrichUsers: jest.fn(),
}));
jest.mock('../database/client', () => ({
	withUserDb: jest.fn(
		(_userId: string, fn: (db: unknown) => Promise<unknown>) => fn({}),
	),
	withAdminDb: jest.fn((fn: (db: unknown) => Promise<unknown>) => fn({})),
}));
jest.mock('./chat.repository', () => ({
	latestMessage: jest.fn(),
	listMessages: jest.fn(),
	saveMessage: jest.fn(),
	mapChatError: jest.fn(),
	toChatMessage: jest.fn(),
}));

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';

/**
 * EN: Groups the chat service tests.
 * ES: Agrupa las pruebas del servicio de chat.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('chat.service', () => {
	/**
	 * EN: Resets the auth mock to user ME before each test.
	 * ES: Reinicia el mock de auth al usuario ME antes de cada prueba.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		jest.mocked(fetchAuthUser).mockResolvedValue({ id: ME } as never);
	});

	/**
	 * EN: Groups the getHistory tests.
	 * ES: Agrupa las pruebas de getHistory.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('getHistory', () => {
		/**
		 * EN: Returns the conversation between accepted friends.
		 * ES: Devuelve la conversación entre amigos aceptados.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns the conversation between accepted friends', async () => {
			const { listMessages } = jest.requireMock('./chat.repository');
			jest.mocked(findBetween).mockResolvedValue({
				requesterId: ME,
				addresseeId: THEM,
				status: 'accepted',
				createdAt: '2024-01-01T00:00:00.000Z',
			});
			listMessages.mockResolvedValue([
				{
					id: 'm1',
					from: ME,
					to: THEM,
					body: 'hola',
					at: '2024-01-01T00:00:00.000Z',
				},
			]);

			const result = await getHistory('token', THEM, { limit: 50 });

			expect(fetchAuthUser).toHaveBeenCalledWith('token');
			expect(withUserDb).toHaveBeenCalledWith(ME, expect.any(Function));
			expect(result).toEqual({
				messages: [
					{
						id: 'm1',
						from: ME,
						to: THEM,
						body: 'hola',
						at: '2024-01-01T00:00:00.000Z',
					},
				],
			});
		});

		/**
		 * EN: Throws 404 without an accepted friendship.
		 * ES: Lanza 404 sin una amistad aceptada.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 404 without an accepted friendship', async () => {
			jest.mocked(findBetween).mockResolvedValue({
				requesterId: ME,
				addresseeId: THEM,
				status: 'pending',
				createdAt: '2024-01-01T00:00:00.000Z',
			});

			await expect(
				getHistory('token', THEM, { limit: 50 }),
			).rejects.toMatchObject({ status: 404 });
		});

		/**
		 * EN: Throws 404 without any relationship.
		 * ES: Lanza 404 sin ninguna relación.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 404 without any relationship', async () => {
			jest.mocked(findBetween).mockResolvedValue(null);

			await expect(
				getHistory('token', THEM, { limit: 50 }),
			).rejects.toMatchObject({ status: 404 });
		});
	});

	/**
	 * EN: Groups the getConversations tests.
	 * ES: Agrupa las pruebas de getConversations.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('getConversations', () => {
		const THIRD = '33333333-3333-4333-8333-333333333333';

		/**
		 * EN: Builds a fake peer profile for the given id.
		 * ES: Construye un perfil de amigo falso para el id dado.
		 * @param id EN: Peer user id. / ES: Identificador del amigo.
		 * @returns EN: Fake peer profile. / ES: Perfil de amigo falso.
		 */
		function peer(id: string) {
			return {
				id,
				email: `${id}@example.com`,
				name: null,
				theme: null,
				avatar: null,
				createdAt: '2024-01-01T00:00:00.000Z',
				lastSignInAt: null,
			};
		}

		/**
		 * EN: Builds a fake friendship row with the given sides and status.
		 * ES: Construye una fila de amistad falsa con los lados y estado dados.
		 * @param requesterId EN: Requester user id. / ES: Identificador del solicitante.
		 * @param addresseeId EN: Addressee user id. / ES: Identificador del destinatario.
		 * @param status EN: Friendship status. / ES: Estado de la amistad.
		 * @returns EN: Fake friendship row. / ES: Fila de amistad falsa.
		 */
		function row(requesterId: string, addresseeId: string, status: string) {
			return {
				requesterId,
				addresseeId,
				status,
				createdAt: '2024-01-01T00:00:00.000Z',
			};
		}

		/**
		 * EN: Builds a fake message with the given id and date.
		 * ES: Construye un mensaje falso con el id y fecha dados.
		 * @param id EN: Message id. / ES: Identificador del mensaje.
		 * @param at EN: ISO date string. / ES: Fecha en cadena ISO.
		 * @returns EN: Fake message. / ES: Mensaje falso.
		 */
		function message(id: string, at: string) {
			return { id, from: ME, to: THEM, body: 'hola', at };
		}

		/**
		 * EN: Stubs friends and repository mocks before each test.
		 * ES: Prepara los mocks de amigos y repositorio antes de cada prueba.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		beforeEach(async () => {
			const { enrichUsers } = jest.requireMock('../friends/friends.service');
			const { latestMessage } = jest.requireMock('./chat.repository');
			const { listForUser } = jest.requireMock(
				'../friends/friendships.repository',
			);
			enrichUsers.mockImplementation(
				/**
				 * EN: Maps ids to fake peer profiles.
				 * ES: Convierte ids en perfiles de amigo falsos.
				 * @param ids EN: Friend user ids. / ES: Identificadores de amigos.
				 * @returns EN: Fake peer profiles. / ES: Perfiles de amigo falsos.
				 */
				(ids: string[]) =>
					Promise.resolve(
						ids.map(
							/**
							 * EN: Maps one id to its fake peer profile.
							 * ES: Convierte un id en su perfil de amigo falso.
							 * @param id EN: Friend user id. / ES: Identificador del amigo.
							 * @returns EN: Fake peer profile. / ES: Perfil de amigo falso.
							 */
							(id) => peer(id),
						),
					),
			);
			listForUser.mockResolvedValue([
				row(ME, THEM, 'accepted'),
				row(ME, THIRD, 'accepted'),
			]);
			latestMessage.mockImplementation(
				/**
				 * EN: Returns a dated fake message per peer.
				 * ES: Devuelve un mensaje falso fechado por amigo.
				 * @param _db EN: Unused database handle. / ES: Manejador de base de datos sin usar.
				 * @param a EN: First user id. / ES: Identificador del primer usuario.
				 * @param b EN: Second user id. / ES: Identificador del segundo usuario.
				 * @returns EN: Message m2 for THEM / message m1 otherwise. / ES: Mensaje m2 para THEM / mensaje m1 si no.
				 */
				(_db: unknown, a: string, b: string) =>
					Promise.resolve(
						b === THEM
							? message('m2', '2024-01-02T00:00:00.000Z')
							: message('m1', '2024-01-01T00:00:00.000Z'),
					),
			);
		});

		/**
		 * EN: Returns one row per accepted friend, most recent first.
		 * ES: Devuelve una fila por amigo aceptado, el más reciente primero.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns one row per accepted friend, most recent first', async () => {
			const result = await getConversations('token');

			expect(result).toEqual({
				conversations: [
					{
						peer: peer(THEM),
						lastMessage: message('m2', '2024-01-02T00:00:00.000Z'),
					},
					{
						peer: peer(THIRD),
						lastMessage: message('m1', '2024-01-01T00:00:00.000Z'),
					},
				],
			});
		});

		/**
		 * EN: Keeps the row with a null last message, sorted last.
		 * ES: Conserva la fila con último mensaje null, ordenada al final.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('keeps the row with a null last message, sorted last', async () => {
			const { latestMessage } = jest.requireMock('./chat.repository');
			latestMessage.mockResolvedValue(null);

			const result = await getConversations('token');

			expect(result.conversations).toHaveLength(2);
			expect(result.conversations.every((c) => c.lastMessage === null)).toBe(
				true,
			);
		});

		/**
		 * EN: Sorts null threads after dated ones either way round.
		 * ES: Ordena hilos vacíos tras los fechados en ambos órdenes.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('sorts null threads after dated ones either way round', async () => {
			const { enrichUsers } = jest.requireMock('../friends/friends.service');
			const { latestMessage } = jest.requireMock('./chat.repository');
			const { listForUser } = jest.requireMock(
				'../friends/friendships.repository',
			);
			const DATED = '33333333-3333-4333-8333-333333333333';
			const EMPTY = '44444444-4444-4444-8444-444444444444';
			enrichUsers.mockImplementation(
				/**
				 * EN: Maps ids to fake peer profiles.
				 * ES: Convierte ids en perfiles de amigo falsos.
				 * @param ids EN: Friend user ids. / ES: Identificadores de amigos.
				 * @returns EN: Fake peer profiles. / ES: Perfiles de amigo falsos.
				 */
				(ids: string[]) =>
					Promise.resolve(
						ids.map(
							/**
							 * EN: Maps one id to its fake peer profile.
							 * ES: Convierte un id en su perfil de amigo falso.
							 * @param id EN: Friend user id. / ES: Identificador del amigo.
							 * @returns EN: Fake peer profile. / ES: Perfil de amigo falso.
							 */
							(id) => peer(id),
						),
					),
			);
			latestMessage.mockImplementation(
				/**
				 * EN: Returns null for the empty peer and a dated message otherwise.
				 * ES: Devuelve null para el amigo vacío y un mensaje fechado si no.
				 * @param _db EN: Unused database handle. / ES: Manejador de base de datos sin usar.
				 * @param _me EN: Current user id. / ES: Identificador del usuario actual.
				 * @param peerId EN: Peer user id. / ES: Identificador del amigo.
				 * @returns EN: Null for the empty peer / dated message otherwise. / ES: Null para el amigo vacío / mensaje fechado si no.
				 */
				(_db: unknown, _me: string, peerId: string) =>
					Promise.resolve(
						peerId === EMPTY ? null : message('m9', '2024-05-05T00:00:00.000Z'),
					),
			);

			listForUser.mockResolvedValue([
				row(ME, DATED, 'accepted'),
				row(EMPTY, ME, 'accepted'),
			]);

			const result = await getConversations('token');

			expect(result.conversations.map((c) => c.peer.id)).toEqual([
				DATED,
				EMPTY,
			]);
		});

		/**
		 * EN: Keeps an already ordered pair without swapping.
		 * ES: Mantiene un par ya ordenado sin intercambiarlo.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('keeps an already ordered pair without swapping', async () => {
			const { enrichUsers } = jest.requireMock('../friends/friends.service');
			const { latestMessage } = jest.requireMock('./chat.repository');
			const { listForUser } = jest.requireMock(
				'../friends/friendships.repository',
			);
			const DATED = '33333333-3333-4333-8333-333333333333';
			const EMPTY = '44444444-4444-4444-8444-444444444444';
			listForUser.mockResolvedValue([
				row(EMPTY, ME, 'accepted'),
				row(ME, DATED, 'accepted'),
			]);
			enrichUsers.mockImplementation(
				/**
				 * EN: Maps ids to fake peer profiles.
				 * ES: Convierte ids en perfiles de amigo falsos.
				 * @param ids EN: Friend user ids. / ES: Identificadores de amigos.
				 * @returns EN: Fake peer profiles. / ES: Perfiles de amigo falsos.
				 */
				(ids: string[]) =>
					Promise.resolve(
						ids.map(
							/**
							 * EN: Maps one id to its fake peer profile.
							 * ES: Convierte un id en su perfil de amigo falso.
							 * @param id EN: Friend user id. / ES: Identificador del amigo.
							 * @returns EN: Fake peer profile. / ES: Perfil de amigo falso.
							 */
							(id) => peer(id),
						),
					),
			);
			latestMessage.mockImplementation(
				/**
				 * EN: Returns null for the empty peer and a dated message otherwise.
				 * ES: Devuelve null para el amigo vacío y un mensaje fechado si no.
				 * @param _db EN: Unused database handle. / ES: Manejador de base de datos sin usar.
				 * @param _me EN: Current user id. / ES: Identificador del usuario actual.
				 * @param peerId EN: Peer user id. / ES: Identificador del amigo.
				 * @returns EN: Null for the empty peer / dated message otherwise. / ES: Null para el amigo vacío / mensaje fechado si no.
				 */
				(_db: unknown, _me: string, peerId: string) =>
					Promise.resolve(
						peerId === EMPTY ? null : message('m9', '2024-05-05T00:00:00.000Z'),
					),
			);

			const result = await getConversations('token');

			expect(result.conversations.map((c) => c.peer.id)).toEqual([
				DATED,
				EMPTY,
			]);
		});

		/**
		 * EN: Ignores non-accepted rows and returns empty without friends.
		 * ES: Ignora filas no aceptadas y devuelve vacío sin amigos.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('ignores non-accepted rows and returns empty without friends', async () => {
			const { listForUser } = jest.requireMock(
				'../friends/friendships.repository',
			);
			listForUser.mockResolvedValue([row(ME, THEM, 'pending')]);

			await expect(getConversations('token')).resolves.toEqual({
				conversations: [],
			});
		});
	});
});
