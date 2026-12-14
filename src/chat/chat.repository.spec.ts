import { sql } from 'drizzle-orm';
import {
	asAdmin,
	asUser,
	createAuthUser,
	createTestDatabase,
} from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { logger } from '../common/logger';
import { addMembers } from '../groups/groups.repository';
import {
	latestMessage,
	listGroupMessages,
	listMessages,
	mapChatError,
	saveGroupMessage,
	saveMessage,
	toChatMessage,
} from './chat.repository';

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

/**
 * EN: Groups the chat repository integration tests.
 * ES: Agrupa las pruebas de integración del repositorio de chat.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('chat.repository', () => {
	let testDb: TestDatabase;

	/**
	 * EN: Creates the test database and its auth users once.
	 * ES: Crea la base de datos de prueba y sus usuarios una vez.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ME);
		await createAuthUser(testDb.sql, THEM);
		await createAuthUser(testDb.sql, OTHER);
	});

	/**
	 * EN: Closes the test database after the suite.
	 * ES: Cierra la base de datos de prueba tras la suite.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterAll(async () => {
		await testDb.close();
	});

	/**
	 * EN: Mutes warnings and clears messages before each test.
	 * ES: Silencia avisos y vacía mensajes antes de cada prueba.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.spyOn(logger, 'warn').mockImplementation(
			/**
			 * EN: Swallows one logger.warn call.
			 * ES: Descarta una llamada a logger.warn.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			() => undefined,
		);
		await testDb.sql`delete from messages`;
	});

	/**
	 * EN: Restores all mocks after each test.
	 * ES: Restaura todos los mocks tras cada prueba.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterEach(() => {
		jest.restoreAllMocks();
	});

	/**
	 * EN: Groups the saveMessage tests.
	 * ES: Agrupa las pruebas de saveMessage.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('saveMessage', () => {
		/**
		 * EN: Inserts the row and maps it to the contract.
		 * ES: Inserta la fila y la adapta al contrato.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('inserts the row and maps it to the contract', async () => {
			const saved = await asUser(
				testDb,
				ME,
				/**
				 * EN: Saves a direct message as the test user.
				 * ES: Guarda un mensaje directo como usuario de prueba.
				 * @param db EN: Database handle with the user session. / ES: Manejador de base de datos con la sesión del usuario.
				 * @returns EN: Saved chat message. / ES: Mensaje de chat guardado.
				 */
				(db) => saveMessage(db, ME, THEM, 'hola'),
			);

			expect(saved.from).toBe(ME);
			expect(saved.to).toBe(THEM);
			expect(saved.body).toBe('hola');
			expect(typeof saved.at).toBe('string');
		});

		/**
		 * EN: Rejects a body outside the allowed length.
		 * ES: Rechaza un cuerpo fuera de la longitud permitida.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('rejects a body outside the allowed length (CHECK)', async () => {
			await expect(
				asUser(
					testDb,
					ME,
					/**
					 * EN: Attempts to save an empty message body.
					 * ES: Intenta guardar un cuerpo de mensaje vacío.
					 * @param db EN: Database handle with the user session. / ES: Manejador de base de datos con la sesión del usuario.
					 * @returns EN: Saved chat message. / ES: Mensaje de chat guardado.
					 */
					(db) => saveMessage(db, ME, THEM, ''),
				),
			).rejects.toThrow();
		});

		/**
		 * EN: Cannot write in the name of another user.
		 * ES: No puede escribir en nombre de otro usuario.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('cannot write in the name of another user (RLS)', async () => {
			await expect(
				asUser(
					testDb,
					OTHER,
					/**
					 * EN: Attempts to save a message as a different sender.
					 * ES: Intenta guardar un mensaje como otro emisor.
					 * @param db EN: Database handle with the other session. / ES: Manejador de base de datos con la otra sesión.
					 * @returns EN: Saved chat message. / ES: Mensaje de chat guardado.
					 */
					(db) => saveMessage(db, ME, THEM, 'hola'),
				),
			).rejects.toThrow();
		});
	});

	/**
	 * EN: Groups the listMessages tests.
	 * ES: Agrupa las pruebas de listMessages.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('listMessages', () => {
		/**
		 * EN: Reads descending and returns ascending, so limit cuts the latest.
		 * ES: Lee en descendente y devuelve en ascendente para cortar lo último.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('reads descending and returns ascending, so limit cuts the latest', async () => {
			await testDb.sql`insert into messages (sender_id, recipient_id, body, created_at) values
				(${ME}, ${THEM}, 'uno', '2024-01-01T10:00:00Z'),
				(${ME}, ${THEM}, 'dos', '2024-01-01T11:00:00Z'),
				(${ME}, ${THEM}, 'tres', '2024-01-01T12:00:00Z')`;

			const messages = await asUser(
				testDb,
				ME,
				/**
				 * EN: Lists the conversation with a limit of two.
				 * ES: Lista la conversación con límite de dos.
				 * @param db EN: Database handle with the user session. / ES: Manejador de base de datos con la sesión del usuario.
				 * @returns EN: Latest two messages ascending. / ES: Dos últimos mensajes en ascendente.
				 */
				(db) => listMessages(db, ME, THEM, { limit: 2 }),
			);

			expect(
				messages.map(
					/**
					 * EN: Extracts the body of one message.
					 * ES: Extrae el cuerpo de un mensaje.
					 * @param m EN: Chat message. / ES: Mensaje de chat.
					 * @returns EN: Message body. / ES: Cuerpo del mensaje.
					 */
					(m) => m.body,
				),
			).toEqual(['dos', 'tres']);
		});

		/**
		 * EN: Returns an empty list without rows.
		 * ES: Devuelve una lista vacía sin filas.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns an empty list without rows', async () => {
			const messages = await asUser(
				testDb,
				ME,
				/**
				 * EN: Lists an empty conversation.
				 * ES: Lista una conversación vacía.
				 * @param db EN: Database handle with the user session. / ES: Manejador de base de datos con la sesión del usuario.
				 * @returns EN: Empty message list. / ES: Lista de mensajes vacía.
				 */
				(db) => listMessages(db, ME, THEM, { limit: 10 }),
			);

			expect(messages).toEqual([]);
		});

		/**
		 * EN: Paginates with the before cursor.
		 * ES: Pagina con el cursor before.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('paginates with the before cursor', async () => {
			await testDb.sql`insert into messages (sender_id, recipient_id, body, created_at) values
				(${ME}, ${THEM}, 'uno', '2024-01-01T10:00:00Z'),
				(${ME}, ${THEM}, 'dos', '2024-01-01T11:00:00Z')`;

			const messages = await asUser(
				testDb,
				ME,
				/**
				 * EN: Lists messages before the given cursor.
				 * ES: Lista mensajes anteriores al cursor dado.
				 * @param db EN: Database handle with the user session. / ES: Manejador de base de datos con la sesión del usuario.
				 * @returns EN: Messages before the cursor. / ES: Mensajes anteriores al cursor.
				 */
				(db) =>
					listMessages(db, ME, THEM, {
						limit: 10,
						before: '2024-01-01T11:00:00Z',
					}),
			);

			expect(
				messages.map(
					/**
					 * EN: Extracts the body of one message.
					 * ES: Extrae el cuerpo de un mensaje.
					 * @param m EN: Chat message. / ES: Mensaje de chat.
					 * @returns EN: Message body. / ES: Cuerpo del mensaje.
					 */
					(m) => m.body,
				),
			).toEqual(['uno']);
		});

		/**
		 * EN: Does not see the conversation of other people.
		 * ES: No ve la conversación de otras personas.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('does not see the conversation of other people (RLS)', async () => {
			await testDb.sql`insert into messages (sender_id, recipient_id, body, created_at)
				values (${OTHER}, ${THEM}, 'privado', '2024-01-01T10:00:00Z')`;

			const messages = await asUser(
				testDb,
				ME,
				/**
				 * EN: Attempts to list someone else conversation.
				 * ES: Intenta listar la conversación de otra persona.
				 * @param db EN: Database handle with the user session. / ES: Manejador de base de datos con la sesión del usuario.
				 * @returns EN: Visible messages. / ES: Mensajes visibles.
				 */
				(db) => listMessages(db, ME, THEM, { limit: 10 }),
			);

			expect(messages).toEqual([]);
		});
	});

	/**
	 * EN: Groups the listGroupMessages tests.
	 * ES: Agrupa las pruebas de listGroupMessages.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('listGroupMessages', () => {
		/**
		 * EN: Filters by group and returns ascending.
		 * ES: Filtra por grupo y devuelve en ascendente.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('filters by group and returns ascending', async () => {
			const groupId = '55555555-5555-4555-8555-555555555555';
			await asAdmin(
				testDb,
				/**
				 * EN: Seeds the group row as admin.
				 * ES: Crea la fila del grupo como admin.
				 * @param db EN: Admin database handle. / ES: Manejador de base de datos admin.
				 * @returns EN: Insert result. / ES: Resultado de la inserción.
				 */
				(db) => {
					void db;
					return db.execute(
						sql`insert into groups (id, name, created_by) values (${groupId}, 'Chat', ${ME})`,
					);
				},
			);
			await asAdmin(
				testDb,
				/**
				 * EN: Adds ME as a group member.
				 * ES: Añade a ME como miembro del grupo.
				 * @param db EN: Admin database handle. / ES: Manejador de base de datos admin.
				 * @returns EN: Added members. / ES: Miembros añadidos.
				 */
				(db) => addMembers(db, groupId, [ME]),
			);

			const saved = await asUser(
				testDb,
				ME,
				/**
				 * EN: Saves a group message as a member.
				 * ES: Guarda un mensaje de grupo como miembro.
				 * @param db EN: Database handle with the user session. / ES: Manejador de base de datos con la sesión del usuario.
				 * @returns EN: Saved chat message. / ES: Mensaje de chat guardado.
				 */
				(db) => saveGroupMessage(db, ME, groupId, 'hola grupo'),
			);

			const messages = await asAdmin(
				testDb,
				/**
				 * EN: Lists the group history as admin.
				 * ES: Lista el historial del grupo como admin.
				 * @param db EN: Admin database handle. / ES: Manejador de base de datos admin.
				 * @returns EN: Group messages ascending. / ES: Mensajes del grupo en ascendente.
				 */
				(db) => listGroupMessages(db, groupId, { limit: 10 }),
			);

			expect(messages).toHaveLength(1);
			expect(messages[0].id).toBe(saved.id);
			expect(messages[0].to).toBe(groupId);
		});

		/**
		 * EN: Cannot write in a group the user is not in.
		 * ES: No puede escribir en un grupo del que no es miembro.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('cannot write in a group the user is not in (RLS)', async () => {
			const groupId = '66666666-6666-4666-8666-666666666666';
			await asAdmin(
				testDb,
				/**
				 * EN: Seeds the group row as admin.
				 * ES: Crea la fila del grupo como admin.
				 * @param db EN: Admin database handle. / ES: Manejador de base de datos admin.
				 * @returns EN: Insert result. / ES: Resultado de la inserción.
				 */
				(db) => {
					void db;
					return db.execute(
						sql`insert into groups (id, name, created_by) values (${groupId}, 'Chat', ${ME})`,
					);
				},
			);

			await expect(
				asUser(
					testDb,
					OTHER,
					/**
					 * EN: Attempts to write as a non-member.
					 * ES: Intenta escribir como no miembro.
					 * @param db EN: Database handle with the other session. / ES: Manejador de base de datos con la otra sesión.
					 * @returns EN: Saved chat message. / ES: Mensaje de chat guardado.
					 */
					(db) => saveGroupMessage(db, OTHER, groupId, 'hola grupo'),
				),
			).rejects.toThrow();
		});

		/**
		 * EN: Returns an empty list without rows.
		 * ES: Devuelve una lista vacía sin filas.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns an empty list without rows', async () => {
			const messages = await asAdmin(
				testDb,
				/**
				 * EN: Lists the history of an unknown group.
				 * ES: Lista el historial de un grupo inexistente.
				 * @param db EN: Admin database handle. / ES: Manejador de base de datos admin.
				 * @returns EN: Empty message list. / ES: Lista de mensajes vacía.
				 */
				(db) =>
					listGroupMessages(db, '77777777-7777-4777-8777-777777777777', {
						limit: 10,
					}),
			);

			expect(messages).toEqual([]);
		});
	});

	/**
	 * EN: Groups the latestMessage tests.
	 * ES: Agrupa las pruebas de latestMessage.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('latestMessage', () => {
		/**
		 * EN: Returns the single latest message.
		 * ES: Devuelve el único último mensaje.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns the single latest message', async () => {
			await testDb.sql`insert into messages (sender_id, recipient_id, body, created_at) values
				(${ME}, ${THEM}, 'uno', '2024-01-01T10:00:00Z'),
				(${ME}, ${THEM}, 'dos', '2024-01-01T11:00:00Z')`;

			const latest = await asUser(
				testDb,
				ME,
				/**
				 * EN: Reads the latest message of the thread.
				 * ES: Lee el último mensaje del hilo.
				 * @param db EN: Database handle with the user session. / ES: Manejador de base de datos con la sesión del usuario.
				 * @returns EN: Latest message or null. / ES: Último mensaje o null.
				 */
				(db) => latestMessage(db, ME, THEM),
			);

			expect(latest?.body).toBe('dos');
		});

		/**
		 * EN: Returns null on an empty thread.
		 * ES: Devuelve null en un hilo vacío.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns null on an empty thread', async () => {
			const latest = await asUser(
				testDb,
				ME,
				/**
				 * EN: Reads the latest message of an empty thread.
				 * ES: Lee el último mensaje de un hilo vacío.
				 * @param db EN: Database handle with the user session. / ES: Manejador de base de datos con la sesión del usuario.
				 * @returns EN: Latest message or null. / ES: Último mensaje o null.
				 */
				(db) => latestMessage(db, ME, THEM),
			);

			expect(latest).toBeNull();
		});
	});

	/**
	 * EN: Groups the toChatMessage tests.
	 * ES: Agrupa las pruebas de toChatMessage.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('toChatMessage', () => {
		/**
		 * EN: Maps a row to the contract.
		 * ES: Adapta una fila al contrato.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('maps a row to the contract', () => {
			expect(
				toChatMessage({
					id: 'm1',
					senderId: ME,
					recipientId: THEM,
					groupId: null,
					body: 'hola',
					createdAt: '2024-01-01T00:00:00.000Z',
				}),
			).toEqual({
				id: 'm1',
				from: ME,
				to: THEM,
				body: 'hola',
				at: '2024-01-01T00:00:00.000Z',
			});
		});
	});

	/**
	 * EN: Groups the mapChatError tests.
	 * ES: Agrupa las pruebas de mapChatError.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('mapChatError', () => {
		/**
		 * EN: Hides engine details behind a generic message.
		 * ES: Oculta detalles del motor tras un mensaje genérico.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('hides engine details behind a generic message', () => {
			const error = mapChatError(
				Object.assign(
					new Error('null value in column "body" violates not-null constraint'),
					{
						code: '23502',
					},
				),
				'write',
			);

			expect(error.status).toBe(500);
			expect(error.message).toBe('Chat is unavailable');
			expect(error.message).not.toContain('constraint');
		});

		/**
		 * EN: Turns a rejected RLS into a 401.
		 * ES: Convierte un rechazo RLS en un 401.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('turns a rejected RLS into a 401', () => {
			const error = mapChatError(
				Object.assign(new Error('permission denied for table messages'), {
					code: '42501',
				}),
				'read',
			);

			expect(error.status).toBe(401);
		});
	});
});
