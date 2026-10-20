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

/** Amistades en las que participa el usuario, en cualquier dirección. */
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
 * La fila entre dos usuarios en cualquier dirección, o null si no hay
 * relación. La PK del par garantiza que como mucho hay una.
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

/** Crea la solicitud pendiente. La PK del par evita el duplicado. */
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
 * Acepta la solicitud pendiente. Solo el destinatario puede (lo impone
 * la política RLS): el filtro incluye `status = pending` para que un
 * accept repetido no toque `updated_at` ni finja trabajo.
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

/** Borra la fila en cualquier dirección. Idempotente: sin fila, éxito. */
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

/** Convierte la fila de la tabla al modelo público. */
export function toFriendship(row: FriendshipRow): Friendship {
	const status = friendshipStatusSchema.safeParse(row.status);
	return {
		status: status.success ? status.data : 'pending',
		createdAt: row.createdAt,
	};
}

/** La fecha de la tabla es un `Date`; el modelo público, una cadena ISO. */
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
 * Traduce errores de Postgres a nuestro formato. Los códigos que
 * delatan colisiones o FK ausente se traducen en el servicio, donde hay
 * contexto; aquí solo viaja lo genérico sin filtrar detalles del motor.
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
