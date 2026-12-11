import { and, eq, or } from 'drizzle-orm';
import { ApiError } from '../common/http/api-error';
import { mapDatabaseError } from '../database/errors';
import { friendships } from '../database/schema';
import type { Db } from '../database/client';
import { friendshipStatusSchema, type Friendship } from '../models';

/**
 * Acceso a la tabla `friendships`. La fila es dirigida: `requester`
 * pidió, `addressee` recibe.
 *
 * Con el rol `authenticated` las políticas RLS limitan las filas a
 * aquellas donde participa quien pregunta, aunque el filtro falle.
 */

/** Fila de `friendships` con los nombres del esquema de TypeScript. */
export interface FriendshipRow {
	requesterId: string;
	addresseeId: string;
	status: string;
	createdAt: string;
}

/**
 * EN: Lists friendships where the user takes part in any direction.
 * ES: Lista amistades donde el usuario participa en cualquier dirección.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param userId EN: Id of the user. / ES: Identificador del usuario.
 * @returns EN: Friendship rows. / ES: Filas de amistad.
 */
export async function listForUser(
	db: Db,
	userId: string,
): Promise<FriendshipRow[]> {
	try {
		const rows = await db
			.select({
				requesterId: friendships.requesterId,
				addresseeId: friendships.addresseeId,
				status: friendships.status,
				createdAt: friendships.createdAt,
			})
			.from(friendships)
			.where(
				or(
					eq(friendships.requesterId, userId),
					eq(friendships.addresseeId, userId),
				),
			);
		return rows.map(toFriendshipRow);
	} catch (error) {
		throw mapFriendshipError(error, 'list');
	}
}

/**
 * EN: Finds the row between two users in any direction or null.
 * ES: Busca la fila entre dos usuarios en cualquier dirección o nulo.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param firstId EN: Id of the first user. / ES: Identificador del primer usuario.
 * @param secondId EN: Id of the second user. / ES: Identificador del segundo usuario.
 * @returns EN: Friendship row on match / null without relation; throws mapped error on engine failure. / ES: Fila de amistad si hay relación / nulo sin relación; lanza error mapeado si falla el motor.
 */
export async function findBetween(
	db: Db,
	firstId: string,
	secondId: string,
): Promise<FriendshipRow | null> {
	try {
		const rows = await db
			.select({
				requesterId: friendships.requesterId,
				addresseeId: friendships.addresseeId,
				status: friendships.status,
				createdAt: friendships.createdAt,
			})
			.from(friendships)
			.where(
				or(
					and(
						eq(friendships.requesterId, firstId),
						eq(friendships.addresseeId, secondId),
					),
					and(
						eq(friendships.requesterId, secondId),
						eq(friendships.addresseeId, firstId),
					),
				),
			)
			.limit(1);
		const row = rows[0];
		return row ? toFriendshipRow(row) : null;
	} catch (error) {
		throw mapFriendshipError(error, 'read');
	}
}

/**
 * EN: Creates the pending request row.
 * ES: Crea la fila de solicitud pendiente.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param requesterId EN: Id of the requester. / ES: Identificador del solicitante.
 * @param addresseeId EN: Id of the addressee. / ES: Identificador del destinatario.
 * @returns EN: Created row. / ES: Fila creada.
 */
export async function createPending(
	db: Db,
	requesterId: string,
	addresseeId: string,
): Promise<FriendshipRow> {
	try {
		const rows = await db
			.insert(friendships)
			.values({ requesterId, addresseeId })
			.returning({
				requesterId: friendships.requesterId,
				addresseeId: friendships.addresseeId,
				status: friendships.status,
				createdAt: friendships.createdAt,
			});
		const row = rows[0];
		if (!row)
			throw ApiError.internal('Database returned an empty friendship row');
		return toFriendshipRow(row);
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapFriendshipError(error, 'write');
	}
}

/**
 * EN: Accepts the pending request as addressee.
 * ES: Acepta la solicitud pendiente como destinatario.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param requesterId EN: Id of the requester. / ES: Identificador del solicitante.
 * @param addresseeId EN: Id of the addressee. / ES: Identificador del destinatario.
 * @returns EN: Accepted row. / ES: Fila aceptada.
 */
export async function acceptAsAddressee(
	db: Db,
	requesterId: string,
	addresseeId: string,
): Promise<FriendshipRow> {
	try {
		const rows = await db
			.update(friendships)
			.set({ status: 'accepted', updatedAt: new Date() })
			.where(
				and(
					eq(friendships.requesterId, requesterId),
					eq(friendships.addresseeId, addresseeId),
					eq(friendships.status, 'pending'),
				),
			)
			.returning({
				requesterId: friendships.requesterId,
				addresseeId: friendships.addresseeId,
				status: friendships.status,
				createdAt: friendships.createdAt,
			});
		const row = rows[0];
		if (!row)
			throw ApiError.internal('Database returned an empty friendship row');
		return toFriendshipRow(row);
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapFriendshipError(error, 'write');
	}
}

/**
 * EN: Deletes the row in any direction idempotently.
 * ES: Borra la fila en cualquier dirección de forma idempotente.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param firstId EN: Id of the first user. / ES: Identificador del primer usuario.
 * @param secondId EN: Id of the second user. / ES: Identificador del segundo usuario.
 * @returns EN: Nothing. / ES: Nada.
 */
export async function removeBetween(
	db: Db,
	firstId: string,
	secondId: string,
): Promise<void> {
	try {
		await db
			.delete(friendships)
			.where(
				or(
					and(
						eq(friendships.requesterId, firstId),
						eq(friendships.addresseeId, secondId),
					),
					and(
						eq(friendships.requesterId, secondId),
						eq(friendships.addresseeId, firstId),
					),
				),
			);
	} catch (error) {
		throw mapFriendshipError(error, 'write');
	}
}

/**
 * EN: Converts the table row into the public model.
 * ES: Convierte la fila de la tabla en el modelo público.
 * @param row EN: Friendship row. / ES: Fila de amistad.
 * @returns EN: Public friendship. / ES: Amistad pública.
 */
export function toFriendship(row: FriendshipRow): Friendship {
	const status = friendshipStatusSchema.safeParse(row.status);
	return {
		status: status.success ? status.data : 'pending',
		createdAt: row.createdAt,
	};
}

/**
 * EN: Converts a database row with Date into an ISO string row.
 * ES: Convierte una fila con Date en una fila con cadena ISO.
 * @param row EN: Database row. / ES: Fila de base de datos.
 * @returns EN: Friendship row. / ES: Fila de amistad.
 */
function toFriendshipRow(row: {
	requesterId: string;
	addresseeId: string;
	status: string;
	createdAt: Date;
}): FriendshipRow {
	return {
		requesterId: row.requesterId,
		addresseeId: row.addresseeId,
		status: row.status,
		createdAt: row.createdAt.toISOString(),
	};
}

/**
 * EN: Translates Postgres errors into our format.
 * ES: Traduce errores de Postgres a nuestro formato.
 * @param error EN: Unknown engine error. / ES: Error desconocido del motor.
 * @param operation EN: Operation being performed. / ES: Operación en curso.
 * @returns EN: API error. / ES: Error de API.
 */
export function mapFriendshipError(
	error: unknown,
	operation: 'list' | 'read' | 'write',
): ApiError {
	return mapDatabaseError(error, {
		label: 'Friendships',
		operation,
		message: 'Friends are unavailable',
	});
}
