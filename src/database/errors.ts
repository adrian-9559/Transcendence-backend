import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';

/**
 * Traducción de errores de Postgres al formato de la API.
 *
 * Antes de la capa Drizzle los datos iban por PostgREST, que traducía
 * sus errores a estados HTTP y aquí solo había que mirar el status.
 * Con conexión directa los errores son los de Postgres: un SQLSTATE
 * (`42501`, `23505`, ...). Este módulo es el único sitio donde se
 * traducen, para que el contrato con el frontend no cambie: los
 * estados y los mensajes son los mismos que ya conocía.
 */

/** Códigos SQLSTATE de Postgres que nos interesan. */
const SQLSTATE = {
	/** Permisos insuficientes: la RLS ha rechazado la operación. */
	INSUFFICIENT_PRIVILEGE: '42501',
	/** Violación de clave única. */
	UNIQUE_VIOLATION: '23505',
	/** Violación de clave ajena. */
	FOREIGN_KEY_VIOLATION: '23503',
	/** Violación de CHECK. */
	CHECK_VIOLATION: '23514',
	/** Violación de unicidad (índice único). */
	UNIQUE_INDEX_VIOLATION: '23506',
	/** Serialization failure: reintentar. */
	SERIALIZATION_FAILURE: '40001',
	/** Deadlock detected: reintentar. */
	DEADLOCK_DETECTED: '40P01',
	/** too many connections */
	TOO_MANY_CONNECTIONS: '53300',
	/** cannot connect now */
	CANNOT_CONNECT_NOW: '57P03',
	/** admin shutdown */
	ADMIN_SHUTDOWN: '57P01',
	/** connection failure */
	CONNECTION_FAILURE: '08006',
	/** socket error */
	SOCKET_ERROR: '08003',
} as const;

export interface DatabaseErrorContext {
	/** Etiqueta para el log: 'Profiles', 'Chat', 'Friendships'… */
	label: string;
	/** Qué se estaba haciendo: 'read', 'write', 'list'. */
	operation: string;
	/** Mensaje genérico que ve el cliente. */
	message: string;
}

/**
 * EN: Extracts the SQLSTATE code from a driver error.
 * ES: Extrae el código SQLSTATE del error del driver.
 * @param error EN: Unknown thrown value / ES: valor lanzado desconocido.
 * @returns EN: SQLSTATE code or undefined / ES: código SQLSTATE o undefined.
 */
export function sqlStateOf(error: unknown): string | undefined {
	if (typeof error !== 'object' || error === null) return undefined;
	const candidate = error as { code?: unknown; cause?: { code?: unknown } };
	if (typeof candidate.code === 'string') return candidate.code;
	if (
		typeof candidate.cause === 'object' &&
		candidate.cause !== null &&
		typeof candidate.cause.code === 'string'
	) {
		return candidate.cause.code;
	}
	return undefined;
}

/**
 * EN: Converts a Postgres error into an ApiError without leaking internals.
 * ES: Convierte un error de Postgres en un ApiError sin filtrar detalles internos.
 * @param error EN: Raw driver error / ES: error crudo del driver.
 * @param context EN: Log label, operation and client message / ES: etiqueta de log, operación y mensaje de cliente.
 * @returns EN: Mapped ApiError / ES: ApiError mapeado.
 */
export function mapDatabaseError(
	error: unknown,
	context: DatabaseErrorContext,
): ApiError {
	const state = sqlStateOf(error);
	logger.warn(
		`${context.label} ${context.operation} rejected (code=${state ?? 'unknown'})`,
	);

	if (state === SQLSTATE.INSUFFICIENT_PRIVILEGE) {
		return ApiError.unauthorized('Invalid or expired token');
	}
	if (state === SQLSTATE.TOO_MANY_CONNECTIONS) {
		return ApiError.tooManyRequests('Too many attempts. Try again later');
	}
	if (
		state === SQLSTATE.CANNOT_CONNECT_NOW ||
		state === SQLSTATE.ADMIN_SHUTDOWN ||
		state === SQLSTATE.CONNECTION_FAILURE ||
		state === SQLSTATE.SOCKET_ERROR
	) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	if (
		state === SQLSTATE.SERIALIZATION_FAILURE ||
		state === SQLSTATE.DEADLOCK_DETECTED
	) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	return ApiError.internal(context.message);
}
