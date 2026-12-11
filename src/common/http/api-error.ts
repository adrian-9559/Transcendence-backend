/**
 * Error de aplicación con estado HTTP y código estable. Todo lo que
 * lanza un handler acaba aquí y lo traduce el `errorHandler` al cuerpo
 * `{ success, data, error }` de la API.
 */
export interface ApiErrorPayload {
	success: false;
	data: null;
	error: {
		code: string;
		message: string;
		details?: unknown;
	};
}

export class ApiError extends Error {
	readonly status: number;
	readonly code: string;
	readonly details?: unknown;

	/**
	 * EN: Creates an application error with HTTP status and code.
	 * ES: Crea un error de aplicación con estado HTTP y código.
	 * @param status EN: HTTP status / ES: estado HTTP.
	 * @param code EN: Stable error code / ES: código de error estable.
	 * @param message EN: Human-readable message / ES: mensaje legible.
	 * @param details EN: Optional extra details / ES: detalles extra opcionales.
	 */
	constructor(
		status: number,
		code: string,
		message: string,
		details?: unknown,
	) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
		this.code = code;
		this.details = details;
	}

	/**
	 * EN: Serializes the error to the API envelope.
	 * ES: Serializa el error al sobre de la API.
	 * @returns EN: Payload with success false and error info / ES: cuerpo con success false e info del error.
	 */
	toPayload(): ApiErrorPayload {
		return {
			success: false,
			data: null,
			error: {
				code: this.code,
				message: this.message,
				...(this.details === undefined ? {} : { details: this.details }),
			},
		};
	}

	/**
	 * EN: Creates a 400 BAD_REQUEST error.
	 * ES: Crea un error 400 BAD_REQUEST.
	 * @param message EN: Error message / ES: mensaje de error.
	 * @param details EN: Optional per-field details / ES: detalles opcionales por campo.
	 * @returns EN: The ApiError instance / ES: la instancia de ApiError.
	 */
	static badRequest(message: string, details?: unknown): ApiError {
		return new ApiError(400, 'BAD_REQUEST', message, details);
	}

	/**
	 * EN: Creates a 401 UNAUTHORIZED error with a mandatory message.
	 * ES: Crea un error 401 UNAUTHORIZED con mensaje obligatorio.
	 * @param message EN: Error message / ES: mensaje de error.
	 * @returns EN: The ApiError instance / ES: la instancia de ApiError.
	 */
	static unauthorized(message: string): ApiError {
		return new ApiError(401, 'UNAUTHORIZED', message);
	}

	/**
	 * EN: Creates a 403 FORBIDDEN error.
	 * ES: Crea un error 403 FORBIDDEN.
	 * @param message EN: Error message / ES: mensaje de error.
	 * @returns EN: The ApiError instance / ES: la instancia de ApiError.
	 */
	static forbidden(message: string): ApiError {
		return new ApiError(403, 'FORBIDDEN', message);
	}

	/**
	 * EN: Creates a 404 NOT_FOUND error.
	 * ES: Crea un error 404 NOT_FOUND.
	 * @param message EN: Error message / ES: mensaje de error.
	 * @returns EN: The ApiError instance / ES: la instancia de ApiError.
	 */
	static notFound(message: string): ApiError {
		return new ApiError(404, 'NOT_FOUND', message);
	}

	/**
	 * EN: Creates a 409 CONFLICT error.
	 * ES: Crea un error 409 CONFLICT.
	 * @param message EN: Error message / ES: mensaje de error.
	 * @returns EN: The ApiError instance / ES: la instancia de ApiError.
	 */
	static conflict(message: string): ApiError {
		return new ApiError(409, 'CONFLICT', message);
	}

	/**
	 * EN: Creates a 413 PAYLOAD_TOO_LARGE error.
	 * ES: Crea un error 413 PAYLOAD_TOO_LARGE.
	 * @param message EN: Error message / ES: mensaje de error.
	 * @returns EN: The ApiError instance / ES: la instancia de ApiError.
	 */
	static payloadTooLarge(message: string): ApiError {
		return new ApiError(413, 'PAYLOAD_TOO_LARGE', message);
	}

	/**
	 * EN: Creates a 429 TOO_MANY_REQUESTS error.
	 * ES: Crea un error 429 TOO_MANY_REQUESTS.
	 * @param message EN: Error message / ES: mensaje de error.
	 * @returns EN: The ApiError instance / ES: la instancia de ApiError.
	 */
	static tooManyRequests(message: string): ApiError {
		return new ApiError(429, 'TOO_MANY_REQUESTS', message);
	}

	/**
	 * EN: Creates a 500 INTERNAL_ERROR error.
	 * ES: Crea un error 500 INTERNAL_ERROR.
	 * @param message EN: Error message / ES: mensaje de error.
	 * @returns EN: The ApiError instance / ES: la instancia de ApiError.
	 */
	static internal(message = 'Internal server error'): ApiError {
		return new ApiError(500, 'INTERNAL_ERROR', message);
	}

	/**
	 * EN: Creates a 503 SERVICE_UNAVAILABLE error.
	 * ES: Crea un error 503 SERVICE_UNAVAILABLE.
	 * @param message EN: Error message / ES: mensaje de error.
	 * @returns EN: The ApiError instance / ES: la instancia de ApiError.
	 */
	static serviceUnavailable(message: string): ApiError {
		return new ApiError(503, 'SERVICE_UNAVAILABLE', message);
	}
}
