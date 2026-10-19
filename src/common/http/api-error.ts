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

	static badRequest(message: string, details?: unknown): ApiError {
		return new ApiError(400, 'BAD_REQUEST', message, details);
	}

	/**
	 * El mensaje es obligatorio a propósito: obliga a que cada error
	 * diga algo concreto (y a que ese texto quede en el catálogo de
	 * API.md §29). Un "Invalid credentials" genérico ya no vale: el
	 * login distingue causas con su propio código.
	 */
	static unauthorized(message: string): ApiError {
		return new ApiError(401, 'UNAUTHORIZED', message);
	}

	static forbidden(message: string): ApiError {
		return new ApiError(403, 'FORBIDDEN', message);
	}

	static notFound(message: string): ApiError {
		return new ApiError(404, 'NOT_FOUND', message);
	}

	static conflict(message: string): ApiError {
		return new ApiError(409, 'CONFLICT', message);
	}

	static payloadTooLarge(message: string): ApiError {
		return new ApiError(413, 'PAYLOAD_TOO_LARGE', message);
	}

	static tooManyRequests(message: string): ApiError {
		return new ApiError(429, 'TOO_MANY_REQUESTS', message);
	}

	static internal(message = 'Internal server error'): ApiError {
		return new ApiError(500, 'INTERNAL_ERROR', message);
	}

	static serviceUnavailable(message: string): ApiError {
		return new ApiError(503, 'SERVICE_UNAVAILABLE', message);
	}
}
