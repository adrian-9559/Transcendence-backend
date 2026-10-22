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

/** Extrae el SQLSTATE del error que dejó el driver. */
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
 * Convierte un error de Postgres en un `ApiError`.
 *
 * El detalle técnico (SQLSTATE, mensaje del motor) nunca sale del
 * servidor: al log, sí; a la respuesta, no.
 */
export function mapDatabaseError(
	error: unknown,
	context: DatabaseErrorContext,
): ApiError {
	const state = sqlStateOf(error);
	logger.warn(
		`${context.label} ${context.operation} rejected (code=${state ?? 'unknown'})`,
	);

	// La RLS ha bloqueado la operación: el token no vale o el usuario
	// no puede tocar esa fila.
	if (state === SQLSTATE.INSUFFICIENT_PRIVILEGE) {
		return ApiError.unauthorized('Invalid or expired token');
	}
	// El proveedor (Supabase) está rejecting por cuota o por
	// mantenimiento.
	if (state === SQLSTATE.TOO_MANY_CONNECTIONS) {
		return ApiError.tooManyRequests('Too many attempts. Try again later');
	}
	// Problema de infraestructura: la base de datos no está disponible.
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
	// Choque de concurrencia: la operación es reintentable.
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
